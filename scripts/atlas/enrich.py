# DeepSeek enrichment for the Knowledge Atlas (KG-KNOWLEDGE-ATLAS §5.5 step 5–6, §13.3).
#   labels : translate missing Simplified-Chinese names (+ glosses) for nodes that only have en/ja labels
#   prereq : judge prerequisite / contrast relations on candidate concept pairs (reason-first, 3 votes)
#   aliastype : classify each node's zh/ja/en aliases (syn/trans/narrow/broad/rel/split/noise; split gets a one-line gloss),
#               reason-first, 3 votes, majority (all different -> NULL)          (D318, KG-CONCEPT-SENSES.md §4.3)
#   define    : genus-differentia definitions def_zh (<= 60 chars) / def_en (<= 30 words) for concept nodes (D318)
#   merge  : write accepted results into the atlas (mt flag, name index, edges with conf/source='llm'), enforce DAG;
#            alias.type/gloss + name.t/w (§4.2: noise -> name row deleted; narrow/broad/rel/split -> w = max(0, rank-3)),
#            node.def_zh/def_en; upgrades a schema-1 atlas in place (alias table, name.t, node.def_*; meta.schema = 2);
#            D324 association edges from enrich_wp.py (wpj table) -> context-layer r edges with pred and source wp-cat/wp-seealso/cn
#            (a judgment is merged only while a cand row with the same a, b, source still exists; stale ones are ignored)
# Results go to a side DB first (resumable: rerun with the same side DB continues). Usage:
#   python enrich.py labels    <atlas.sqlite> <side.sqlite> [limit] [field_qid ...]
#   python enrich.py prereq    <atlas.sqlite> <side.sqlite> [limit] [field_qid ...]
#   python enrich.py aliastype <atlas.sqlite> <side.sqlite> [limit] [field_qid ...] [--dry-run]
#   python enrich.py define    <atlas.sqlite> <side.sqlite> [limit] [field_qid ...] [--dry-run]
#   python enrich.py merge     <atlas.sqlite> <side.sqlite> [--allow-stub]
#       (refuses a side DB holding enrich_wp.py judge --dry-run stub rows unless --allow-stub; smoke-test copies only)
# --dry-run: no gateway calls; a deterministic stub answers instead (pipeline smoke test without network).
import json, os, re, sqlite3, sys, time, threading, unicodedata, urllib.request, zlib
from concurrent.futures import ThreadPoolExecutor, as_completed

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gates import ALIAS_TYPES, CLASSIFIED_LANGS, agg_type, name_weight

GATEWAY = "http://127.0.0.1:3425/v1/messages"
# 2026-11-19：auto/ 路线被上游风控拦截、trae 路线额度用尽后，评估 MiniMax-M3.1-Flash 可接替（M3 会编造属名、前置判定过保守，不用）
MODEL = os.environ.get("ATLAS_MODEL", "trae-cn/deepseek-v4.1-flash-max")
LAB_BATCH = int(os.environ.get("ATLAS_LAB_BATCH", "20"))    # 思考型模型（M3.1-Flash）用 10，否则推理吃掉回复上限、整批丢失
LAB_MAXTOK = int(os.environ.get("ATLAS_LAB_MAXTOK", "4000"))  # M3.1-Flash 用 8000
THREADS = int(os.environ.get("ATLAS_THREADS", "16"))  # 长跑时调低以免触发上游风控
ATY_BATCH = int(os.environ.get("ATLAS_ATY_BATCH", "10"))      # aliastype：每次请求的节点数
ATY_MAX_ALIASES = int(os.environ.get("ATLAS_ATY_MAX_ALIASES", "16"))  # 每个节点每次至多送这么多别名，余下的下次续跑
DEF_BATCH = int(os.environ.get("ATLAS_DEF_BATCH", "20"))      # define：每次请求的节点数
DEF_KINDS = tuple(k for k in os.environ.get("ATLAS_DEF_KINDS", "concept").split(",") if k)   # 哪些种类写标准定义
DEF_ZH_MAX, DEF_EN_MAX = 60, 30                               # 字 / 词；超长的丢弃（下次续跑重写），不截断
DRY = [False]
WP_SOURCES = ("wp-cat", "wp-seealso", "cn", "user-agg")       # D324 增密边的 edge.source（enrich_wp.py）；user-agg = D325 匿名汇总确认
t0 = time.time()
def log(*a):
    print(f"[{time.time()-t0:7.0f}s]", *a, flush=True)

FAILS = [0]
def call(system, user, max_tokens=2000, retries=4):
    if FAILS[0] >= 20:
        raise SystemExit("网关连续 20 次失败（多半是上游风控拦截），停止；稍后重跑会从断点续上")
    body = {"model": MODEL, "max_tokens": max_tokens, "system": system, "messages": [{"role": "user", "content": user}]}
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    for i in range(retries):
        try:
            req = urllib.request.Request(GATEWAY, data=data, headers={"content-type": "application/json; charset=utf-8", "x-api-key": "dummy", "anthropic-version": "2023-06-01"})
            r = json.load(urllib.request.urlopen(req, timeout=180))
            FAILS[0] = 0
            return "".join(c.get("text", "") for c in r.get("content", []) if c.get("type") == "text")
        except Exception as e:
            time.sleep(2 * (i + 1))
    FAILS[0] += 1
    return ""

def stub(system, user, vote=0):
    # --dry-run 的确定性桩：按请求内容（JSON）和票序号生成固定回答，覆盖多数 / 二比一 / 三票各异 / split 说明等分支
    data = json.loads(user)
    if system is ATY_SYS:
        out = {}
        for q, it in data.items():
            arr = []
            for al in it["aliases"]:
                h = zlib.crc32(f"{q}|{al['lang']}|{al['text']}".encode("utf-8"))
                k = h % len(ALIAS_TYPES)
                if h % 11 == 0: k = (k + vote) % len(ALIAS_TYPES)               # 三票各异 -> NULL
                elif h % 5 == 0 and vote == 2: k = (k + 1) % len(ALIAS_TYPES)    # 二比一 -> 多数
                t = ALIAS_TYPES[k]
                arr.append({"i": al["i"], "type": t, "gloss": f"桩：「{al['text']}」所指的另一义项" if t == "split" else None})
            out[q] = arr
        return "桩推理：逐条分析略。\n" + json.dumps(out, ensure_ascii=False)
    if system is DEF_SYS:
        out = {}
        for q, it in data.items():
            nm = it.get("zh") or it.get("en") or q
            out[q] = {"zh": f"{it.get('parent') or '某类事物'}中以{nm}为名的一种（桩定义）"[:DEF_ZH_MAX],
                      "en": f"A kind of {it.get('parentEn') or 'thing'} named {it.get('en') or q} (stub)."}
        return "桩推理：属与种差略。\n" + json.dumps(out, ensure_ascii=False)
    return ""

def ask(system, user, max_tokens, vote=0):
    return stub(system, user, vote) if DRY[0] else call(system, user, max_tokens)

def last_json(text, kind="{"):
    # the last top-level JSON object/array in the text
    close = "}" if kind == "{" else "]"
    end = text.rfind(close)
    while end != -1:
        depth = 0
        for i in range(end, -1, -1):
            ch = text[i]
            if ch == close: depth += 1
            elif ch == kind:
                depth -= 1
                if depth == 0:
                    try:
                        return json.loads(text[i:end + 1])
                    except Exception:
                        break
        end = text.rfind(close, 0, end)
    return None

def norm(s):
    s = unicodedata.normalize("NFKC", s).lower()
    return re.sub(r"[\s　·・\-_'\"()（）\[\]【】《》〈〉,，.。:：;；!！?？/]+", "", s)

# ------------------------------------------------------------------ labels
LABEL_SYS = """你是严谨的中文百科编辑。把给出的条目名称译成规范的简体中文名称，供中文知识图谱使用。
要求：
- 用中文维基百科、百度百科、教科书里的通行译名；人名用标准音译（如 Immanuel Kant → 伊曼努尔·康德），地名用民政部 / 新华社译名；
- 学术概念用学科通用术语；作品名不加书名号；缩写词（如 DNA、NASA）保留原文；
- 拿不准的给最常见译法，绝不编造；没有通行中文名的专有名词可保留原文；
- 同时把英文说明（gloss）译成不超过 20 字的中文说明；没有说明的给 null。
只输出 JSON 对象：{"Q编号": {"zh": "中文名", "gloss": "中文说明或 null"}, ...}，必须覆盖输入的每个编号。"""

def run_labels(atlas, side, limit, fields=()):
    a = sqlite3.connect(atlas)
    s = sqlite3.connect(side, check_same_thread=False)
    s.execute("CREATE TABLE IF NOT EXISTS mt_zh(node INTEGER PRIMARY KEY, zh TEXT, gloss TEXT)")
    done = {r[0] for r in s.execute("SELECT node FROM mt_zh")}
    flt, args = "", []
    if fields:
        flt = "AND field IN (%s)" % ",".join("?" * len(fields))
        args = [int(f.lstrip("Q")) for f in fields]
    rows = [r for r in a.execute(f"SELECT id, en, ja, gloss_en, kind FROM node WHERE zh IS NULL AND (en IS NOT NULL OR ja IS NOT NULL) {flt} ORDER BY rank DESC LIMIT ?", (*args, limit)) if r[0] not in done]
    log("labels todo", len(rows))
    lock = threading.Lock()
    batches = [rows[i:i + LAB_BATCH] for i in range(0, len(rows), LAB_BATCH)]
    def job(batch):
        items = {f"Q{r[0]}": {"name": r[1] or r[2], "kind": r[4], "gloss": r[3]} for r in batch}
        out = last_json(call(LABEL_SYS, json.dumps(items, ensure_ascii=False), LAB_MAXTOK)) or {}
        res = []
        for r in batch:
            v = out.get(f"Q{r[0]}")
            if isinstance(v, dict) and isinstance(v.get("zh"), str) and v["zh"].strip():
                g = v.get("gloss") if isinstance(v.get("gloss"), str) else None
                res.append((r[0], v["zh"].strip()[:80], g.strip()[:60] if g else None))
        return res
    n = 0
    with ThreadPoolExecutor(THREADS) as ex:
        for fut in as_completed([ex.submit(job, b) for b in batches]):
            res = fut.result()
            with lock:
                s.executemany("INSERT OR REPLACE INTO mt_zh VALUES (?,?,?)", res)
                n += 1
                if n % 50 == 0:
                    s.commit(); log("labels batches", n, "/", len(batches))
    s.commit()
    log("labels DONE", s.execute("SELECT count(*) FROM mt_zh").fetchone()[0])

# ------------------------------------------------------------------ prereq
PRE_SYS = """你在为一份严格的知识图谱判定知识点之间的关系。每对给出 A、B（名称与一句说明）。逐对判定，只选一项：
- prereq：A 是 B 的前置——学 B 时需要用到 A 的内容，不懂 A 就难以真正理解 B（思想史上 B 是对 A 的直接回应也算）；
- prereq_rev：B 是 A 的前置；
- contrast：A 与 B 容易混淆，需要对照学习（不是上下位，也不是一般相关）；
- none：以上都不是（仅仅相关、同属一个领域、上下位但学习上不必有先后，都选 none）。
特别注意：B 只是 A 在某个地区、时期、群体中的具体情况（如「犹太人」与「白俄罗斯犹太人历史」），或 B 只是 A 的一个实例 / 成员 / 条目
（如「立法机构」与某国某届议会、「干支」与「甲午」），这是「属于」，不是前置，选 none。
宁缺毋滥：拿不准一律 none。
先对每一对用一句话分析，最后一行只输出 JSON 数组：[{"i":序号,"rel":"prereq|prereq_rev|contrast|none"}, ...]，覆盖每一对。"""

def candidate_pairs(a, limit, fields):
    # concept pairs that Wikidata already links (broader / example / application / assoc), both endpoints concepts,
    # ranked by endpoint importance; plus siblings sharing a parent among top concepts.
    q = """SELECT e.src, e.dst, (n1.rank + n2.rank) AS w FROM edge e JOIN node n1 ON n1.id = e.src JOIN node n2 ON n2.id = e.dst
           WHERE e.type IN ('b','e','u','r') AND n1.kind = 'concept' AND n2.kind = 'concept' {flt} ORDER BY w DESC LIMIT ?"""
    flt = ""
    args = []
    if fields:
        flt = "AND n1.field IN (%s)" % ",".join("?" * len(fields))
        args = [int(f.lstrip("Q")) for f in fields]
    seen = set()
    out = []
    for s_, d_, w in a.execute(q.format(flt=flt), (*args, limit)):
        k = (min(s_, d_), max(s_, d_))
        if k in seen: continue
        seen.add(k); out.append(k)
    return out

def run_prereq(atlas, side, limit, fields):
    a = sqlite3.connect(atlas)
    s = sqlite3.connect(side, check_same_thread=False)
    s.execute("CREATE TABLE IF NOT EXISTS pre(a INTEGER, b INTEGER, votes TEXT, PRIMARY KEY(a, b))")
    done = {(r[0], r[1]) for r in s.execute("SELECT a, b FROM pre")}
    pairs = [p for p in candidate_pairs(a, limit, fields) if p not in done]
    info = {}
    st = a.execute
    def lab(i):
        if i not in info:
            r = a.execute("SELECT zh, en, gloss_zh, gloss_en FROM node WHERE id = ?", (i,)).fetchone()
            info[i] = (r[0] or r[1] or f"Q{i}", r[2] or r[3] or "")
        return info[i]
    for p in pairs: lab(p[0]); lab(p[1])
    log("prereq todo", len(pairs))
    lock = threading.Lock()
    batches = [pairs[i:i + 10] for i in range(0, len(pairs), 10)]
    def one_vote(batch):
        lines = [f"{k+1}. A=「{info[x][0]}」（{info[x][1]}）  B=「{info[y][0]}」（{info[y][1]}）" for k, (x, y) in enumerate(batch)]
        arr = last_json(call(PRE_SYS, "\n".join(lines), 2500), "[") or []
        m = {}
        for it in arr:
            try:
                m[int(it["i"]) - 1] = str(it["rel"])
            except Exception:
                pass
        return [m.get(k, "?") for k in range(len(batch))]
    def job(batch):
        votes = [one_vote(batch) for _ in range(3)]
        return [(x, y, json.dumps([v[k] for v in votes])) for k, (x, y) in enumerate(batch)]
    n = 0
    with ThreadPoolExecutor(THREADS) as ex:
        for fut in as_completed([ex.submit(job, b) for b in batches]):
            res = fut.result()
            with lock:
                s.executemany("INSERT OR REPLACE INTO pre VALUES (?,?,?)", res)
                n += 1
                if n % 50 == 0:
                    s.commit(); log("prereq batches", n, "/", len(batches))
    s.commit()
    log("prereq DONE", s.execute("SELECT count(*) FROM pre").fetchone()[0])

# ------------------------------------------------------------------ aliastype (D318)
ATY_SYS = """你在为一份严格的知识图谱整理条目的别名。每个条目给出编号、标签（中 / 英 / 日）、种类、说明，以及若干别名（序号 i、语言 lang、文本 text）。
对每个别名判定它和该条目是什么关系，只选一项：
- syn：同义——指的就是这个条目本身的另一个名称（简称、全称、旧称、俗称、学名）；
- trans：译名或写法变体——同一名称的另一种译法、音译、繁简 / 大小写 / 拼写 / 符号变体；
- narrow：更窄——是该条目下的一个更具体的概念、一个子类、一个侧面或一个实例；
- broad：更宽——是包含该条目的更大的概念；
- rel：相关——有关联，但既不是同一个概念，也不是上下位；
- split：译名分化——同一个外语概念在这种语言里分化出的另一个义项（例：英文 meritocracy 在中文里分化为指政治制度的「精英政治」和指「回报应按个人功绩分配」这一信念的「优绩主义」；对标签为「精英政治」的条目，「优绩主义」是 split）。选 split 时必须在 gloss 里用一句话（不超过 30 字）说明这个别名所指的那个义项；
- noise：错误或无意义的别名（误填、其他条目的名字、与本条目无关的词）。
判定看含义，不看字面：别名和标签字面相近、或被列为别名，都不等于同义。拿不准是不是 syn 时，选更保守的类型（narrow / rel / split），不要猜 syn。
先逐个条目用一两句话分析每个别名的含义，最后一行只输出 JSON 对象：
{"Q编号": [{"i": 序号, "type": "syn|trans|narrow|broad|rel|split|noise", "gloss": "仅 split 时填写，其余为 null"}, ...], ...}
必须覆盖输入的每个条目的每个别名。"""

def majority(votes):
    valid = [v for v in votes if v in ALIAS_TYPES]
    for t in ALIAS_TYPES:
        if valid.count(t) >= 2: return t
    return None

def field_filter(fields, col="n.field"):
    if not fields: return "", []
    return "AND %s IN (%s)" % (col, ",".join("?" * len(fields))), [int(f.lstrip("Q")) for f in fields]

def run_aliastype(atlas, side, limit, fields=()):
    a = sqlite3.connect(atlas)
    if not a.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='alias'").fetchone():
        raise SystemExit("全谱库没有 alias 表：请用新版 build_atlas.py 重建（schema 2）——别名原文只在 extract 输出里")
    s = sqlite3.connect(side, check_same_thread=False)
    s.execute("CREATE TABLE IF NOT EXISTS aty(node INTEGER, lang TEXT, norm TEXT, type TEXT, gloss TEXT, votes TEXT, PRIMARY KEY(node, lang, norm))")
    done = {(r[0], r[1], r[2]) for r in s.execute("SELECT node, lang, norm FROM aty")}
    flt, args = field_filter(fields)
    # 只处理有 zh 或 ja 别名的节点，按 rank 降序；全谱库里已分好类的别名（之前合并过的）不再送
    nodes = a.execute(f"""SELECT n.id, n.zh, n.en, n.ja, n.kind, n.gloss_zh, n.gloss_en FROM node n
        WHERE n.redirect IS NULL AND EXISTS (SELECT 1 FROM alias al WHERE al.node = n.id AND al.lang IN ('zh','ja')) {flt}
        ORDER BY n.rank DESC LIMIT ?""", (*args, limit)).fetchall()
    ph = ",".join("?" * len(CLASSIFIED_LANGS))
    todo = []
    for n in nodes:
        als = [r for r in a.execute(f"SELECT lang, text, norm FROM alias WHERE node = ? AND lang IN ({ph}) AND type IS NULL ORDER BY lang, norm",
                                    (n[0], *CLASSIFIED_LANGS)) if (n[0], r[0], r[2]) not in done][:ATY_MAX_ALIASES]
        if als: todo.append((n, als))
    log("aliastype todo nodes", len(todo), "aliases", sum(len(x[1]) for x in todo))
    lock = threading.Lock()
    batches = [todo[i:i + ATY_BATCH] for i in range(0, len(todo), ATY_BATCH)]
    def payload(batch):
        items = {}
        for n, als in batch:
            items[f"Q{n[0]}"] = {"zh": n[1], "en": n[2], "ja": n[3], "kind": n[4], "gloss": n[5] or n[6],
                                 "aliases": [{"i": k + 1, "lang": lg, "text": tx} for k, (lg, tx, nm) in enumerate(als)]}
        return json.dumps(items, ensure_ascii=False)
    def one_vote(batch, user, vote):
        out = last_json(ask(ATY_SYS, user, LAB_MAXTOK, vote)) or {}
        m = {}
        for n, als in batch:
            arr = out.get(f"Q{n[0]}")
            if not isinstance(arr, list): continue
            for it in arr:
                try:
                    k = int(it["i"]) - 1
                    t = str(it.get("type") or "").strip().lower()
                    g = it.get("gloss") if isinstance(it.get("gloss"), str) and it["gloss"].strip() else None
                    if 0 <= k < len(als): m[(n[0], k)] = (t if t in ALIAS_TYPES else "?", g)
                except Exception:
                    pass
        return m
    def job(batch):
        user = payload(batch)
        votes = [one_vote(batch, user, v) for v in range(3)]
        res = []
        for n, als in batch:
            for k, (lg, tx, nm) in enumerate(als):
                vs = [v.get((n[0], k), ("?", None)) for v in votes]
                ts = [t for t, g in vs]
                if all(t == "?" for t in ts): continue   # 三票全失败：不入库，下次续跑重判
                t = majority(ts)                          # 三票各异（或有效票不足两张一致）-> NULL，保持未分类
                gloss = next((g for tt, g in vs if tt == "split" and g), None) if t == "split" else None
                res.append((n[0], lg, nm, t, gloss.strip()[:60] if gloss else None, json.dumps(ts)))
        return res
    n = 0
    with ThreadPoolExecutor(THREADS) as ex:
        for fut in as_completed([ex.submit(job, b) for b in batches]):
            res = fut.result()
            with lock:
                s.executemany("INSERT OR REPLACE INTO aty VALUES (?,?,?,?,?,?)", res)
                n += 1
                if n % 50 == 0:
                    s.commit(); log("aliastype batches", n, "/", len(batches))
    s.commit()
    log("aliastype DONE", dict(s.execute("SELECT coalesce(type,'(null)'), count(*) FROM aty GROUP BY 1").fetchall()))

# ------------------------------------------------------------------ define (D318)
DEF_SYS = """你是严谨的百科编辑，为知识图谱条目写「属加种差」式的标准定义：先指出它属于哪一类（属，即最贴近的上位概念），再写出它区别于同类其他成员的本质特征（种差）。
要求：
- 中文定义不超过 60 字，英文定义不超过 30 个词；各一句话；不举例、不写历史沿革、不写评价；
- 只定义给出的这个条目（看标签、说明与上级），不要混入同名的其他义项，也不要写成上级或下级概念的定义；
- 不要用条目名称本身来解释它（避免循环定义）；
- 拿不准的条目两种语言都给 null，绝不编造。
先逐个条目用一句话确定属与种差，最后一行只输出 JSON 对象：{"Q编号": {"zh": "中文定义或 null", "en": "English definition or null"}, ...}，覆盖输入的每个编号。"""

def run_define(atlas, side, limit, fields=()):
    a = sqlite3.connect(atlas)
    ncols = {r[1] for r in a.execute("PRAGMA table_info(node)")}
    s = sqlite3.connect(side, check_same_thread=False)
    s.execute("CREATE TABLE IF NOT EXISTS def(node INTEGER PRIMARY KEY, zh TEXT, en TEXT)")
    done = {r[0] for r in s.execute("SELECT node FROM def")}
    flt, args = field_filter(fields)
    need = "AND (n.def_zh IS NULL OR n.def_en IS NULL)" if "def_zh" in ncols else ""
    kph = ",".join("?" * len(DEF_KINDS))
    rows = [r for r in a.execute(f"""SELECT n.id, n.zh, n.en, n.ja, n.kind, n.gloss_zh, n.gloss_en, p.zh, p.en FROM node n
        LEFT JOIN node p ON p.id = n.parent
        WHERE n.redirect IS NULL AND n.kind IN ({kph}) AND (n.zh IS NOT NULL OR n.en IS NOT NULL) {need} {flt}
        ORDER BY n.rank DESC LIMIT ?""", (*DEF_KINDS, *args, limit)) if r[0] not in done]
    log("define todo", len(rows))
    lock = threading.Lock()
    batches = [rows[i:i + DEF_BATCH] for i in range(0, len(rows), DEF_BATCH)]
    def ok_zh(v): return v.strip() if isinstance(v, str) and v.strip() and len(v.strip()) <= DEF_ZH_MAX else None
    def ok_en(v): return v.strip() if isinstance(v, str) and v.strip() and len(v.split()) <= DEF_EN_MAX else None
    def job(batch):
        items = {f"Q{r[0]}": {"zh": r[1], "en": r[2], "ja": r[3], "kind": r[4], "gloss": r[5] or r[6], "parent": r[7], "parentEn": r[8]} for r in batch}
        out = last_json(ask(DEF_SYS, json.dumps(items, ensure_ascii=False), LAB_MAXTOK)) or {}
        res = []
        for r in batch:
            v = out.get(f"Q{r[0]}")
            if not isinstance(v, dict): continue
            z, e = ok_zh(v.get("zh")), ok_en(v.get("en"))
            if z or e: res.append((r[0], z, e))   # 两种都没有（拿不准 / 超长）：不入库，下次续跑重写
        return res
    n = 0
    with ThreadPoolExecutor(THREADS) as ex:
        for fut in as_completed([ex.submit(job, b) for b in batches]):
            res = fut.result()
            with lock:
                s.executemany("INSERT OR REPLACE INTO def VALUES (?,?,?)", res)
                n += 1
                if n % 50 == 0:
                    s.commit(); log("define batches", n, "/", len(batches))
    s.commit()
    log("define DONE", s.execute("SELECT count(*), count(zh), count(en) FROM def").fetchone())

# ------------------------------------------------------------------ merge
def ensure_schema(a):
    """Upgrade a schema-1 atlas in place (idempotent): alias table, name.t, node.def_zh/def_en, meta.schema = 2."""
    a.execute("CREATE TABLE IF NOT EXISTS alias(node INTEGER, lang TEXT, text TEXT, norm TEXT, type TEXT, gloss TEXT, PRIMARY KEY(node, lang, norm)) WITHOUT ROWID")
    if "t" not in {r[1] for r in a.execute("PRAGMA table_info(name)")}:
        a.execute("ALTER TABLE name ADD COLUMN t TEXT")
        # schema 1：标签行 w = rank + 1，别名行 w = rank
        a.execute("UPDATE name SET t = 'L' WHERE w > (SELECT rank FROM node WHERE node.id = name.node) + 0.5")
        log("upgraded: name.t")
    ncols = {r[1] for r in a.execute("PRAGMA table_info(node)")}
    for c in ("def_zh", "def_en"):
        if c not in ncols:
            a.execute(f"ALTER TABLE node ADD COLUMN {c} TEXT"); log("upgraded: node." + c)
    a.execute("INSERT OR REPLACE INTO meta(k, v) VALUES ('schema', '2')")

def apply_alias_types(a, keys):
    """Recompute name.t / name.w for (node, norm) keys from the aggregated alias.type (KG-CONCEPT-SENSES §4.2)."""
    rk = {}
    upd = dele = ins = 0
    for node, k in keys:
        t = agg_type([r[0] for r in a.execute("SELECT type FROM alias WHERE node = ? AND norm = ?", (node, k))])
        row = a.execute("SELECT t FROM name WHERE norm = ? AND node = ?", (k, node)).fetchone()
        if row is not None and row[0] == "L": continue   # 与某个标签变体同名：标签优先
        if node not in rk: rk[node] = (a.execute("SELECT rank FROM node WHERE id = ?", (node,)).fetchone() or (0.0,))[0]
        if t == "noise":
            if row is not None:
                a.execute("DELETE FROM name WHERE norm = ? AND node = ?", (k, node)); dele += 1
        elif row is not None:
            a.execute("UPDATE name SET w = ?, t = ? WHERE norm = ? AND node = ?", (name_weight(rk[node], t), t, k, node)); upd += 1
        elif t is not None:
            # 之前判 noise 删掉、这次改判的，或超出每变体 6 个上限的别名：分好类（非 noise）的别名都进名称索引
            a.execute("INSERT INTO name(norm, node, w, t) VALUES (?,?,?,?)", (k, node, name_weight(rk[node], t), t)); ins += 1
    return upd, dele, ins

def wpj_stub_rows(s):
    """enrich_wp.py judge --dry-run 写的桩行数（wpj.stub = 1）；旧旁路库没有 stub 列时看 meta.dry_run。"""
    if not s.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wpj'").fetchone(): return 0
    if "stub" in {r[1] for r in s.execute("PRAGMA table_info(wpj)")}:
        return s.execute("SELECT count(*) FROM wpj WHERE stub = 1").fetchone()[0]
    has_meta = s.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").fetchone()
    if has_meta and s.execute("SELECT 1 FROM meta WHERE k = 'dry_run' AND v = '1'").fetchone():
        return s.execute("SELECT count(*) FROM wpj").fetchone()[0]
    return 0

def run_merge(atlas, side, allow_stub=False):
    s = sqlite3.connect(side)
    stub_n = wpj_stub_rows(s)
    if stub_n and not allow_stub:
        # 在动全谱库之前就拒绝：桩结果绝不能进发布库。正式重判：python enrich_wp.py judge <atlas> <side>（会先清掉桩行）
        raise SystemExit(f"旁路库含 {stub_n} 条 --dry-run 桩判定（wpj.stub=1），拒绝合并；先跑正式 judge 重判，或仅在冒烟用的副本上加 --allow-stub")
    a = sqlite3.connect(atlas)
    ensure_schema(a)
    tabs = {r[0] for r in s.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if "mt_zh" in tabs:
        rows = s.execute("SELECT node, zh, gloss FROM mt_zh").fetchall()
        a.executemany("UPDATE node SET zh = ?, gloss_zh = coalesce(gloss_zh, ?), mt = 1 WHERE id = ? AND zh IS NULL", [(z, g, n) for n, z, g in rows])
        rk = dict(a.execute("SELECT id, rank FROM node WHERE mt = 1").fetchall())
        a.executemany("INSERT OR IGNORE INTO name(norm, node, w, t) VALUES (?,?,?,'L')", [(norm(z), n, (rk.get(n) or 0) + 1.0) for n, z, g in rows if norm(z)])
        log("merged labels", len(rows))
    if "aty" in tabs:
        rows = s.execute("SELECT node, lang, norm, type, gloss FROM aty").fetchall()
        a.executemany("UPDATE alias SET type = ?, gloss = ? WHERE node = ? AND lang = ? AND norm = ?",
                      [(t, g if t == "split" else None, n, lg, k) for n, lg, k, t, g in rows])
        keys = {(n, k) for n, lg, k, t, g in rows}
        # 繁体别名（zht，不送模型）：其简体形式与某个已分类的 zh 别名同名时继承该类型（優績主義 ← 优绩主义）
        try:
            import opencc
            t2s = opencc.OpenCC("t2s")
            nodes = sorted({n for n, lg, k, t, g in rows})
            inh = []
            for n in nodes:
                zh = {k: (t, g) for k, t, g in a.execute("SELECT norm, type, gloss FROM alias WHERE node = ? AND lang = 'zh'", (n,))}
                for tx, k in a.execute("SELECT text, norm FROM alias WHERE node = ? AND lang = 'zht'", (n,)).fetchall():
                    hit = zh.get(norm(t2s.convert(tx)))
                    if hit: inh.append((hit[0], hit[1], n, k)); keys.add((n, k))
            a.executemany("UPDATE alias SET type = ?, gloss = ? WHERE node = ? AND lang = 'zht' AND norm = ?", inh)
            log("zht aliases inherited", len(inh))
        except ImportError:
            log("opencc not installed: zht aliases keep type NULL")
        upd, dele, ins = apply_alias_types(a, sorted(keys))
        log("merged alias types", len(rows), "name rows updated", upd, "deleted (noise)", dele, "inserted", ins)
    if "def" in tabs:
        rows = s.execute("SELECT node, zh, en FROM def").fetchall()
        a.executemany("UPDATE node SET def_zh = coalesce(?, def_zh), def_en = coalesce(?, def_en) WHERE id = ?", [(z, e, n) for n, z, e in rows])
        log("merged definitions", len(rows))
    if "pre" in tabs:
        # 只替换本旁路库判过的那些对（两个方向都删），别的旁路库合并进来的 llm 边保留——分批多次合并不互相覆盖
        judged = s.execute("SELECT a, b FROM pre").fetchall()
        a.executemany("DELETE FROM edge WHERE source = 'llm' AND ((src = ? AND dst = ?) OR (src = ? AND dst = ?))", [(x, y, y, x) for x, y in judged])
        acc = []
        for x, y, v in s.execute("SELECT a, b, votes FROM pre"):
            votes = json.loads(v)
            for rel in ("prereq", "prereq_rev", "contrast"):
                if votes.count(rel) == 3:  # unanimous only (宁缺毋滥)
                    if rel == "prereq": acc.append((x, y, "p"))
                    elif rel == "prereq_rev": acc.append((y, x, "p"))
                    else: acc.append((min(x, y), max(x, y), "c"))
        # DAG enforcement for prerequisites: add edges unless they close a cycle
        succ = {}
        for src, dst in a.execute("SELECT src, dst FROM edge WHERE type = 'p'"):
            succ.setdefault(src, set()).add(dst)
        def reach(u, v):
            stack, seen = [u], {u}
            while stack:
                x = stack.pop()
                if x == v: return True
                for y in succ.get(x, ()):
                    if y not in seen: seen.add(y); stack.append(y)
            return False
        kept = dropped = 0
        for src, dst, t in acc:
            if t == "p":
                if reach(dst, src): dropped += 1; continue
                succ.setdefault(src, set()).add(dst)
            a.execute("INSERT INTO edge VALUES (?,?,?,NULL,1.0,'llm')", (src, dst, t)); kept += 1
        log("merged relations", kept, "dropped (cycle)", dropped)
    if "wpj" in tabs:
        # D324 中心化增密（enrich_wp.py judge）：只写情境层 r 边，带 pred 与 edge.source；none / 不定的不收。
        # 判定必须仍有同 (a, b, source) 的候选（cand）：page_props 补载入后名字派生的候选被作废，
        # 这些旧判定（stale）一律忽略，绝不据此写边；忽略条数打印出来。
        # 先删本旁路库有效判定涉及的对上的增密来源边（两个方向），再按判定插入——重复合并不重复、不覆盖别的来源。
        if stub_n: log(f"WARNING: --allow-stub：合并了 {stub_n} 条桩判定——这份全谱只能用于冒烟，不能发布")
        join = ("EXISTS (SELECT 1 FROM cand c WHERE c.a = j.a AND c.b = j.b AND c.source = j.source)"
                if "cand" in tabs else "0")
        stale = s.execute(f"SELECT count(*) FROM wpj j WHERE NOT ({join})").fetchone()[0]
        if stale: log("merge: ignored", stale, "stale association judgments (no matching cand)")
        ph = ",".join("?" * len(WP_SOURCES))
        judged = s.execute(f"SELECT j.a, j.b FROM wpj j WHERE {join}").fetchall()
        a.executemany(f"DELETE FROM edge WHERE source IN ({ph}) AND ((src = ? AND dst = ?) OR (src = ? AND dst = ?))",
                      [(*WP_SOURCES, x, y, y, x) for x, y in judged])
        kept = skipped = 0
        for x, y, src_, t, d, pred, conf in s.execute(
                f"SELECT j.a, j.b, j.source, j.type, j.dir, j.pred, j.conf FROM wpj j "
                f"WHERE j.type IS NOT NULL AND j.type != 'none' AND {join}").fetchall():
            if src_ not in WP_SOURCES or not pred: skipped += 1; continue
            if a.execute("SELECT count(*) FROM node WHERE id IN (?, ?)", (x, y)).fetchone()[0] < 2: skipped += 1; continue
            if a.execute("SELECT 1 FROM edge WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?) LIMIT 1", (x, y, y, x)).fetchone():
                skipped += 1; continue   # 全谱里已有别的边（维基数据 / 其他来源）：不重复连
            sd = (y, x) if d == "B" else (x, y)
            a.execute("INSERT INTO edge VALUES (?,?,'r',?,?,?)", (*sd, pred, conf if conf is not None else 1.0, src_))
            kept += 1
        log("merged association edges", kept, "skipped", skipped, "stale (ignored)", stale)
    stats = json.loads(a.execute("SELECT v FROM meta WHERE k='stats'").fetchone()[0])
    stats["edges"] = {r[0]: r[1] for r in a.execute("SELECT type, count(*) FROM edge GROUP BY type")}
    stats["machine_zh"] = a.execute("SELECT count(*) FROM node WHERE mt = 1").fetchone()[0]
    stats["aliases"] = a.execute("SELECT count(*) FROM alias").fetchone()[0]
    stats["alias_types"] = {r[0]: r[1] for r in a.execute("SELECT coalesce(type, '(null)'), count(*) FROM alias GROUP BY 1")}
    stats["definitions"] = dict(zip(("zh", "en"), a.execute("SELECT count(def_zh), count(def_en) FROM node").fetchone()))
    a.execute("UPDATE meta SET v = ? WHERE k = 'stats'", (json.dumps(stats, ensure_ascii=False),))
    a.commit()
    log("merge DONE", json.dumps(stats, ensure_ascii=False))

if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    ALLOW_STUB = "--allow-stub" in sys.argv[1:]
    argv = [x for x in sys.argv[1:] if x not in ("--dry-run", "--allow-stub")]
    DRY[0] = "--dry-run" in sys.argv[1:]
    if len(argv) < 3: raise SystemExit("usage: python enrich.py labels|prereq|aliastype|define|merge <atlas.sqlite> <side.sqlite> [limit] [field_qid ...] [--dry-run] | merge ... [--allow-stub]")
    cmd, atlas, side = argv[0], argv[1], argv[2]
    lim = int(argv[3]) if len(argv) > 3 else 10**9
    if DRY[0] and cmd not in ("aliastype", "define"): raise SystemExit("--dry-run 只用于 aliastype / define")
    if DRY[0]: log("DRY RUN: stub answers, no gateway calls")
    if cmd == "labels": run_labels(atlas, side, lim, argv[4:])
    elif cmd == "prereq": run_prereq(atlas, side, lim, argv[4:])
    elif cmd == "aliastype": run_aliastype(atlas, side, lim, argv[4:])
    elif cmd == "define": run_define(atlas, side, lim, argv[4:])
    elif cmd == "merge": run_merge(atlas, side, ALLOW_STUB)
    else: raise SystemExit("unknown command: " + cmd)
