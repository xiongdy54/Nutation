# Stream-extract a compact subset from the Wikidata JSON dump.
# Keeps: items with an en/zh/ja Wikipedia sitelink ("items"), and class items with P279 but no such sitelink ("classes").
# Usage: python extract.py <dump.json.bz2> <out_dir> [workers]
import io, os, sys, time, gzip
import multiprocessing as mp

LANGS_L = ("en", "zh", "zh-hans", "zh-hant", "zh-cn", "zh-tw", "zh-hk", "ja")
LANGS_D = ("en", "zh", "zh-hans", "zh-hant", "ja")
SITES = ("enwiki", "zhwiki", "jawiki")
ITEM_PROPS = ("P31", "P279", "P361", "P527", "P737", "P1066", "P802", "P800", "P50", "P135", "P101", "P106", "P2579",
              "P921", "P461", "P1889", "P61", "P170", "P138", "P17", "P27", "P276", "P710", "P1269", "P366", "P2283",
              "P425", "P1830", "P828", "P1542", "P156", "P155", "P144", "P941", "P1441", "P460", "P5125", "P1557",
              "P171", "P136", "P495", "P131", "P30", "P407", "P452", "P69", "P108", "P463", "P793", "P607", "P1344", "P140", "P1435", "P1080")
TIME_PROPS = ("P569", "P570", "P571", "P576", "P580", "P582", "P585", "P577")

def year(v):
    try:
        t = v["time"]
        y = int(t[:t.index("-", 1)])
        return y
    except Exception:
        return None

def compact(e):
    import orjson
    sl = e.get("sitelinks") or {}
    out = {"id": e["id"]}
    s = {k: sl[k]["title"] for k in SITES if k in sl}
    if s: out["sl"] = s
    out["n"] = len(sl)
    lab = e.get("labels") or {}
    out["l"] = {k: lab[k]["value"] for k in LANGS_L if k in lab}
    des = e.get("descriptions") or {}
    d = {k: des[k]["value"] for k in LANGS_D if k in des}
    if d: out["d"] = d
    al = e.get("aliases") or {}
    a = {k: [x["value"] for x in al[k][:8]] for k in LANGS_L if k in al}
    if a: out["a"] = a
    cl = e.get("claims") or {}
    c = {}
    for p in ITEM_PROPS:
        vs = []
        for st in cl.get(p, ()):
            if st.get("rank") == "deprecated": continue
            dv = st.get("mainsnak", {}).get("datavalue")
            if dv and dv.get("type") == "wikibase-entityid":
                vid = dv["value"].get("id")
                if vid and vid[0] == "Q": vs.append(vid)
        if vs: c[p] = vs[:40]
    for p in TIME_PROPS:
        for st in cl.get(p, ()):
            dv = st.get("mainsnak", {}).get("datavalue")
            if dv and dv.get("type") == "time":
                y = year(dv["value"])
                if y is not None: c[p] = y; break
    if c: out["c"] = c
    return orjson.dumps(out)

def work(batch):
    import orjson
    items, classes = [], []
    for line in batch:
        line = line.rstrip(b",\n\r ")
        if len(line) < 3: continue
        try:
            e = orjson.loads(line)
        except Exception:
            continue
        if e.get("type") != "item": continue
        sl = e.get("sitelinks") or {}
        rec = compact(e)
        (items if any(k in sl for k in SITES) else classes).append(rec)
    return items, classes

def batches(path, workers, size=2000):
    import indexed_bzip2
    raw = indexed_bzip2.open(path, parallelization=workers)
    f = io.BufferedReader(raw, buffer_size=64 * 1024 * 1024)
    b = []
    try:
        for line in f:
            if (b'"enwiki"' in line or b'"zhwiki"' in line or b'"jawiki"' in line or b'"P279"' in line):
                b.append(line)
                if len(b) >= size:
                    yield b; b = []
    except Exception as ex:
        print("STREAM-ERROR", ex, flush=True)
    if b: yield b

def main():
    src, outd = sys.argv[1], sys.argv[2]
    nw = int(sys.argv[3]) if len(sys.argv) > 3 else 16
    os.makedirs(outd, exist_ok=True)
    fi = gzip.open(os.path.join(outd, "items.jsonl.gz"), "wb", compresslevel=3)
    fc = gzip.open(os.path.join(outd, "classes.jsonl.gz"), "wb", compresslevel=3)
    t0 = time.time(); ni = nc = 0; nb = 0
    # 有界提交：Pool.imap 会把输入无限预读进队列（解压快于解析时内存爆掉），这里在途批次至多 2×进程数，且保持输出顺序
    from collections import deque
    with mp.Pool(nw) as pool:
        pending = deque()
        def drain(one):
            nonlocal ni, nc, nb
            items, classes = one.get()
            for r in items: fi.write(r + b"\n")
            for r in classes: fc.write(r + b"\n")
            ni += len(items); nc += len(classes); nb += 1
            if nb % 500 == 0:
                print(f"{time.time()-t0:.0f}s items={ni} classes={nc}", flush=True)
        for b in batches(src, max(4, nw // 2)):
            pending.append(pool.apply_async(work, (b,)))
            while len(pending) >= nw * 2:
                drain(pending.popleft())
        while pending:
            drain(pending.popleft())
    fi.close(); fc.close()
    print(f"DONE {time.time()-t0:.0f}s items={ni} classes={nc}", flush=True)

if __name__ == "__main__":
    main()
