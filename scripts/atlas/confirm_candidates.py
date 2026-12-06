# D325 匿名汇总确认：把 report-worker 的 confirmations 导出（JSON 或 CSV）聚合成候选对。
#
# 同一 (a, b, type) 被至少 k 个不同设备确认 → 候选（k 默认 3，--k 可调）；同一设备重复确认只算一次。
# 无向类型（related_to / contrasts_with）把 (a,b) 与 (b,a) 视为同一对。
#
# 用法：
#   python confirm_candidates.py <export.json|export.csv> [-o candidates.csv] [--k 3]
#   python confirm_candidates.py <export> --side <work.sqlite>
#
#   --side：把候选写入 enrich_wp.py 的旁路库 cand 表（source = 'user-agg'，lang 留空、ctx 记设备数），
#           之后用 enrich.py merge 合并；不给 --side 时只输出 CSV（默认写到 stdout）。
#
# 导出（Cloudflare D1，--json 的输出是 [{"results": [...], "success": true, "meta": {...}}]）：
#   npx wrangler d1 execute atlas-report --remote --json \
#     --command "SELECT a, b, type, device, atlas_built_at, created_at FROM confirmations" > confirmations.json
#
# enrich_wp.py 的 judge 认 user-agg 来源（优先级最低）：只有 user-agg 的候选对用两端节点的导语原文判定，
# 没有原文的跳过；判过的才由 enrich.py merge 合并为情境层 r 边（README 有说明）。
import argparse
import csv
import json
import os
import re
import sqlite3
import sys

UNDIRECTED = {"related_to", "contrasts_with"}   # 与 src/lib/knowledge.ts 的 KP_RELATION_TYPES 对应的无向类型
SOURCE = "user-agg"
CSV_COLS = ("a", "b", "type", "devices")


def iter_rows(data):
    """展开 wrangler --json 的 [{"results": [...]}] 包装，也接受裸数组 / 单行对象。"""
    if isinstance(data, list):
        for x in data:
            yield from iter_rows(x)
    elif isinstance(data, dict):
        if "results" in data:
            yield from iter_rows(data["results"])
        else:
            yield data


def load_rows(path):
    with open(path, encoding="utf-8-sig") as f:
        text = f.read()
    if path.lower().endswith(".json") or text.lstrip()[:1] in ("{", "["):
        return list(iter_rows(json.loads(text)))
    return list(csv.DictReader(text.splitlines()))


def qnum(q):
    m = re.fullmatch(r"Q([0-9]+)", str(q or "").strip())
    return int(m.group(1)) if m else None


def pair_key(row):
    a = str(row.get("a") or "").strip()
    b = str(row.get("b") or "").strip()
    t = str(row.get("type") or "").strip()
    if qnum(a) is None or qnum(b) is None or not t or a == b:
        return None
    if t in UNDIRECTED and qnum(a) > qnum(b):
        a, b = b, a
    return (a, b, t)


def aggregate(rows, k=3):
    """返回 [{a, b, type, devices}]，只含至少 k 个不同设备的对；设备数按去重后计。"""
    groups = {}
    for row in rows:
        key = pair_key(row)
        dev = str(row.get("device") or "").strip()
        if key is None or not dev:
            continue
        groups.setdefault(key, set()).add(dev)
    out = []
    for (a, b, t), devices in groups.items():
        if len(devices) >= k:
            out.append({"a": a, "b": b, "type": t, "devices": len(devices)})
    out.sort(key=lambda r: (r["type"], qnum(r["a"]) or 0, qnum(r["b"]) or 0, r["a"], r["b"]))
    return out


def write_csv(candidates, fh):
    w = csv.writer(fh, lineterminator="\n")
    w.writerow(CSV_COLS)
    for c in candidates:
        w.writerow([c["a"], c["b"], c["type"], c["devices"]])


def write_side(candidates, side):
    """写进 enrich_wp.py 旁路库的 cand 表（与 enrich_wp.work_db 的表结构一致）。"""
    w = sqlite3.connect(side)
    w.execute("""CREATE TABLE IF NOT EXISTS cand(a INTEGER, b INTEGER, source TEXT, lang TEXT, ctx TEXT,
                                                  PRIMARY KEY(a, b, source, lang)) WITHOUT ROWID""")
    w.execute("CREATE INDEX IF NOT EXISTS cand_b ON cand(b)")
    n = 0
    for c in candidates:
        # lang 只作来源标注；聚合结果与语言无关，留空。ctx 记设备数，便于人工抽查。
        # cand 约定 a < b（enrich_wp.py）；方向不存于 cand，由 judge 的 from 决定，所以统一成 min/max 不丢信息
        x, y = sorted((qnum(c["a"]), qnum(c["b"])))
        cur = w.execute("INSERT OR IGNORE INTO cand(a, b, source, lang, ctx) VALUES (?,?,?,?,?)",
                        (x, y, SOURCE, "", f"{c['devices']} devices"))
        n += cur.rowcount
    w.commit()
    w.close()
    return n


def main(argv=None):
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="D325 匿名汇总确认 → 候选对")
    ap.add_argument("input", help="confirmations 的 JSON（wrangler --json）或 CSV 导出")
    ap.add_argument("-o", "--out", help="候选 CSV 输出路径（默认 stdout）")
    ap.add_argument("--k", type=int, default=3, help="至少多少个不同设备确认才算候选（默认 3）")
    ap.add_argument("--side", help="写入 enrich_wp.py 旁路库（cand 表，source='user-agg'）")
    o = ap.parse_args(argv)
    if o.k < 1:
        raise SystemExit("--k 必须 ≥ 1")
    if not os.path.exists(o.input):
        raise SystemExit(f"找不到输入文件：{o.input}")

    candidates = aggregate(load_rows(o.input), o.k)
    if o.out:
        with open(o.out, "w", encoding="utf-8", newline="") as f:
            write_csv(candidates, f)
        print(f"wrote {len(candidates)} candidates to {o.out}", file=sys.stderr)
    else:
        write_csv(candidates, sys.stdout)
    if o.side:
        n = write_side(candidates, o.side)
        print(f"wrote {n} new cand rows (source={SOURCE}) to {o.side}", file=sys.stderr)


if __name__ == "__main__":
    main()
