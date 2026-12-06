# Knowledge Atlas builder (docs/design/KG-KNOWLEDGE-ATLAS.md §5). Deterministic; no AI in this stage.
# schema 2 (D318, KG-CONCEPT-SENSES.md §4.1): every alias goes to the `alias` table (type NULL = unclassified, filled by
# `enrich.py aliastype` + `merge`); `name.t` = 'L' for label rows, NULL for alias rows; `node.def_zh/def_en` stay NULL
# until `enrich.py define` + `merge`.
# Usage: python build_atlas.py <extract_dir> <out.sqlite> [fields.json]
# Input: <extract_dir>/items.jsonl.gz (en/zh/ja Wikipedia items) and classes.jsonl.gz (P279 classes without such articles).
import gzip, heapq, json, math, os, re, sqlite3, sys, time, unicodedata
from array import array
from collections import defaultdict

try:
    import orjson
    loads = orjson.loads
except Exception:
    loads = json.loads
import opencc

T2S = opencc.OpenCC("t2s")
S2T = opencc.OpenCC("s2t")
t0 = time.time()
def log(*a):
    print(f"[{time.time()-t0:7.0f}s]", *a, flush=True)

def qn(q):  # "Q123" -> 123
    return int(q[1:])

# ---------------- classes used for kind classification (verified against Wikidata API) ----------------
EXCLUDE_ROOTS = [4167410, 13406463, 4167836, 11266439, 14204246, 13442814, 15407973, 22808320, 101352, 202444, 577, 14795564, 47150325]
HUMAN = 5
TAXON = 16521
EVENT_ROOT = 1190554          # occurrence
ORG_ROOT = 43229              # organization
PLACE_ROOTS = [2221906, 618123, 56061, 486972]
WORK_ROOTS = [386724, 47461344, 17537576, 95074]
ARTIFACT_ROOTS = [811979, 16686448]
COUNTRY_CLASSES = [6256, 3624078]
# 思想流派 / 运动 / 意识形态：维基数据把它们挂在「社会运动 → 组织」下，按知识算概念（真实全谱实测：存在主义被判成组织）
IDEA_ROOTS = [49773, 7257, 2198855, 1387659, 2915955, 12765852]
TIME_PROPS = ("P569", "P570", "P571", "P576", "P580", "P582", "P585", "P577")

# ---------------- relation mapping ----------------
# (src_role, pred) : how claim "S P O" becomes an edge (a, b, type, pred) meaning "a —pred→ b"
ASSOC = {
    "P737": ("rev", "影响"), "P1066": ("fwd", "师从"), "P802": ("rev", "师从"), "P800": ("fwd", "著有"), "P50": ("rev", "著有"),
    "P135": ("fwd", "属于流派"), "P61": ("rev", "提出"), "P170": ("rev", "创作"), "P921": ("fwd", "论述"), "P710": ("rev", "参与"),
    "P1344": ("fwd", "参与"), "P607": ("fwd", "参与"), "P276": ("fwd", "位于"), "P138": ("fwd", "得名于"), "P155": ("rev", "先于"),
    "P156": ("fwd", "先于"), "P828": ("rev", "导致"), "P1542": ("fwd", "导致"), "P69": ("fwd", "就读于"), "P108": ("fwd", "任职于"),
    "P463": ("fwd", "成员"), "P101": ("fwd", "研究"), "P144": ("fwd", "改编自"), "P941": ("fwd", "受启发于"), "P1441": ("fwd", "出自"),
    "P793": ("fwd", "重大事件"),
}
BROADER_PROPS = ("P279", "P361", "P171", "P131", "P1269")
CONTRAST_PROPS = ("P1889", "P461")
# placement (Dijkstra) edge weights: child reached from parent through these claims "child P parent"
PLACE_W = {"P279": 1.0, "P361": 1.0, "P171": 1.0, "P131": 1.0, "P1269": 1.0, "P2579": 1.0, "P135": 1.0, "P425": 1.0,
           "P101": 1.2, "P31": 1.3, "P106": 1.5, "P921": 1.6, "P136": 1.5, "P17": 2.2, "P30": 2.5}
HUB_INSTANCES = 5000
# 传播屏障（KG-KNOWLEDGE-ATLAS §5.5 第 4 步，前缀试建实测的泄漏点，ID 已经 Wikidata API 核对）：
# 顶层本体 / 元概念本身可以归类，但不再向下传播——否则「概念 → 音乐类型 → 所有歌曲」整树落进哲学。
BARRIERS = {151885, 12737077, 194980, 2, 5067949, 3249551, 223557, 11042, 1230015, 9081, 35120, 7184903, 16889133,
            5127848, 937228, 483247, 930933, 1207505, 21146257, 488383, 2424752, 28877, 19478619, 1914636, 16686448,
            386724, 17537576, 1190554, 17553950, 1047113, 336, 6042535, 427581, 215627, 795052, 11028, 211364, 11471}
# 锚点：关键类目直接钉到学科（按 fields_seed 的英文名），距离 0.2，先于任何长链到达。
ANCHORS = {188451: "music", 2088357: "music", 201658: "film", 15416: "film", 2431196: "film", 659563: "video game",
           223393: "literature", 7397: "computer science", 42889: "transport", 728: "military science",
           13406554: "sport", 16510064: "sport", 2066131: "sport", 12857432: "history", 3024240: "history",
           82794: "geography", 7725634: "literature", 571: "literature", 201788: "history", 24925: "literature",
           189533: "education", 35798: "political science", 2135465: "law"}
# 「所属国家 / 所在大洲」只对这些种类参与归类（歌曲、概念不因国家进地理）；「国籍」P27 不参与
COUNTRY_KINDS = {"place", "organization", "event", "artifact"}

def norm(s):
    s = unicodedata.normalize("NFKC", s).lower()
    return re.sub(r"[\s　·・\-_'\"()（）\[\]【】《》〈〉,，.。:：;；!！?？/]+", "", s)

CJK_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")
ZH_KEYS = ("zh-hans", "zh-cn", "zh", "zh-hant", "zh-tw", "zh-hk")
def best_zh(l):
    # 优先含汉字的变体（有的条目简体标签误填了英文，如 Q253255「p value」，而「zh」是「P值」）
    for want_cjk in (True, False):
        for k in ZH_KEYS:
            v = l.get(k)
            if v and (bool(CJK_RE.search(v)) or not want_cjk):
                return v if k in ("zh-hans", "zh-cn") else T2S.convert(v)
    return None

def best_zht(l, zh):
    for k in ("zh-hant", "zh-tw", "zh-hk"):
        if k in l: return l[k]
    return S2T.convert(zh) if zh else None

def main():
    src, out = sys.argv[1], sys.argv[2]
    fields_path = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(__file__), "fields_seed.json")
    if os.path.exists(out): os.remove(out)
    stage_path = out + ".stage"
    if os.path.exists(stage_path): os.remove(stage_path)
    st = sqlite3.connect(stage_path)
    st.execute("PRAGMA journal_mode=OFF"); st.execute("PRAGMA synchronous=OFF")
    st.execute("CREATE TABLE ent(q INTEGER PRIMARY KEY, j BLOB)")
    st.execute("CREATE TABLE cl(s INTEGER, p TEXT, o INTEGER)")

    wiki = set()                 # items with en/zh/ja article
    nsl = {}                     # sitelink count
    p31 = defaultdict(list)      # item -> classes
    sub = defaultdict(list)      # class -> superclasses (P279) incl. no-article classes
    has_time = set()
    has_made = set()             # 有创立时间 / 创作者 / 发现者：人造物的实物性证据
    en_label = {}                # for resolving curated fields (only wiki items)
    place_claims = []            # (child, prop, parent) for Dijkstra
    # ---------- pass 1 ----------
    import glob
    def parts(prefix):
        single = os.path.join(src, prefix + ".jsonl.gz")
        return sorted(glob.glob(os.path.join(src, prefix + ".*.jsonl.gz"))) or ([single] if os.path.exists(single) else [])
    for fn, is_wiki in [(p, False) for p in parts("classes")] + [(p, True) for p in parts("items")]:
        path = fn
        batch, cbatch = [], []
        with gzip.open(path, "rb") as f:
            for i, line in enumerate(f):
                e = loads(line)
                q = qn(e["id"])
                c = e.get("c", {})
                for cls in c.get("P31", ()): p31[q].append(qn(cls))
                for sup in c.get("P279", ()): sub[q].append(qn(sup))
                if not is_wiki: continue
                wiki.add(q)
                nsl[q] = e.get("n", 0)
                if any(p in c for p in TIME_PROPS): has_time.add(q)
                if "P571" in c or "P170" in c: has_made.add(q)   # 发现者 P61 多用于概念（遗忘曲线），不算实物性证据
                en = e.get("l", {}).get("en")
                if en: en_label.setdefault(en.lower(), []).append(q)
                batch.append((q, line))
                for p, vs in c.items():
                    if p in TIME_PROPS or not isinstance(vs, list): continue
                    for v in vs:
                        o = qn(v)
                        if p in PLACE_W or p in BROADER_PROPS: place_claims.append((q, p, o))
                        if p in ASSOC or p in CONTRAST_PROPS or p in ("P31", "P136", "P366", "P2283", "P279", "P361", "P171", "P131", "P1269"):
                            cbatch.append((q, p, o))
                if len(batch) >= 50000:
                    st.executemany("INSERT OR REPLACE INTO ent VALUES (?,?)", batch); batch = []
                    st.executemany("INSERT INTO cl VALUES (?,?,?)", cbatch); cbatch = []
                if i % 1000000 == 0 and i: log(fn, i)
        if batch: st.executemany("INSERT OR REPLACE INTO ent VALUES (?,?)", batch)
        if cbatch: st.executemany("INSERT INTO cl VALUES (?,?,?)", cbatch)
    st.commit()
    log("pass1", "wiki", len(wiki), "claims", st.execute("SELECT count(*) FROM cl").fetchone()[0])

    # ---------- class closures ----------
    children = defaultdict(list)
    for c, sups in sub.items():
        for s in sups: children[s].append(c)
    def closure(roots):
        seen = set(roots); stack = list(roots)
        while stack:
            x = stack.pop()
            for y in children.get(x, ()):
                if y not in seen: seen.add(y); stack.append(y)
        return seen
    excl = closure(EXCLUDE_ROOTS)
    ev = closure([EVENT_ROOT]); org = closure([ORG_ROOT]); place = closure(PLACE_ROOTS)
    work = closure(WORK_ROOTS); arti = closure(ARTIFACT_ROOTS); idea = closure(IDEA_ROOTS)
    log("closures", len(excl), len(ev), len(org), len(place), len(work), len(arti))

    kind = {}
    for q in wiki:
        cls = p31.get(q, ())
        if any(c in excl for c in cls): continue
        is_class = q in sub
        if HUMAN in cls: k = "person"
        elif TAXON in cls: k = "taxon"
        elif is_class: k = "concept"
        elif any(c in idea for c in cls): k = "concept"
        elif any(c in ev for c in cls) and q in has_time: k = "event"
        elif any(c in place for c in cls): k = "place"
        elif any(c in org for c in cls): k = "organization"
        elif any(c in work for c in cls): k = "work"
        elif any(c in arti for c in cls) and q in has_made: k = "artifact"
        else: k = "concept"
        kind[q] = k
    log("kinds", {k: sum(1 for v in kind.values() if v == k) for k in set(kind.values())})
    keep = kind  # dict q -> kind

    # ---------- structure: domains / fields ----------
    seed = json.load(open(fields_path, encoding="utf-8"))
    domains, fields = [], []
    for di, (dname, labels) in enumerate(seed):
        domains.append((-(di + 1), dname))
        for lab in labels:
            cands = [q for q in en_label.get(lab.lower(), []) if q in keep]
            if not cands: log("field not found", lab); continue
            q = max(cands, key=lambda x: nsl.get(x, 0))
            fields.append((q, -(di + 1), lab))
    field_set = {q for q, _, _ in fields}
    # pseudo fields for unplaced kinds (synthetic negative ids under existing domains)
    PSEUDO = {"person": ("人物", "历史"), "place": ("地点", None), "event": ("事件", "历史"), "work": ("作品", "艺术与娱乐"),
              "organization": ("组织与机构", "社会科学"), "taxon": ("生物类群", "自然科学"), "artifact": ("人造物", "工程与技术"), "concept": ("其他概念", None)}
    dom_by_name = {n: d for d, n in domains}
    geo_dom = -(len(domains) + 1); domains.append((geo_dom, "地理"))
    misc_dom = -(len(domains) + 1); domains.append((misc_dom, "综合"))
    pseudo_field = {}
    for i, (k, (name, dname)) in enumerate(PSEUDO.items()):
        fid = -(1000 + i)
        pseudo_field[k] = (fid, name, dom_by_name.get(dname, geo_dom if k == "place" else misc_dom))
    log("fields", len(fields), "pseudo", len(pseudo_field))

    # ---------- placement: weighted multi-source Dijkstra from fields downward ----------
    down = defaultdict(list)   # parent -> [(child, w, prop)]
    inst_count = defaultdict(int)
    for s, p, o in place_claims:
        if p == "P31": inst_count[o] += 1
    for s, p, o in place_claims:
        if s not in keep or p not in PLACE_W: continue
        if p == "P31" and (inst_count[o] > HUB_INSTANCES): continue
        if p in ("P17", "P30") and keep[s] not in COUNTRY_KINDS: continue
        down[o].append((s, PLACE_W[p], p))
    # countries seed geography
    countries = [q for q in keep if any(c in COUNTRY_CLASSES for c in p31.get(q, ()))]
    dist = {}; parent = {}; via = {}; field_of = {}
    heap = []
    for q, d, lab in fields:
        dist[q] = 0.0; parent[q] = None; field_of[q] = q; heapq.heappush(heap, (0.0, q))
    field_by_en = {lab.lower(): q for q, d, lab in fields}
    for aq, fen in ANCHORS.items():
        fq = field_by_en.get(fen)
        if fq is None or aq not in keep or aq in field_set: continue
        dist[aq] = 0.2; parent[aq] = fq; via[aq] = "anchor"; field_of[aq] = fq; heapq.heappush(heap, (0.2, aq))
    geo_f = pseudo_field["place"][0]
    for q in countries:
        if q in dist: continue
        dist[q] = 0.5; parent[q] = geo_f; via[q] = "P31"; field_of[q] = geo_f; heapq.heappush(heap, (0.5, q))
    while heap:
        d, x = heapq.heappop(heap)
        if d > dist.get(x, 1e18): continue
        if x in BARRIERS: continue   # 屏障：自己已归类，不再向下传播
        for (y, w, p) in down.get(x, ()):
            nd = d + w
            if y in field_set: continue
            if nd < dist.get(y, 1e18):
                dist[y] = nd; parent[y] = x; via[y] = p; field_of[y] = field_of[x]; heapq.heappush(heap, (nd, y))
    unplaced = 0
    for q, k in keep.items():
        if q not in field_of:
            unplaced += 1
            pf = pseudo_field[k][0]
            field_of[q] = pf; parent[q] = pf; via[q] = "kind"
    log("placed", len(keep) - unplaced, "unplaced", unplaced)

    # subtree sizes on placement tree -> topics
    kids = defaultdict(list)
    for q in keep:
        p = parent.get(q)
        if p is not None and p in keep: kids[p].append(q)
    size = {}
    order = sorted(keep, key=lambda q: -dist.get(q, 99))
    for q in order:
        size[q] = 1 + sum(size.get(c, 1) for c in kids.get(q, ()))
    TOPIC_MIN = 30
    topic = {}
    for q in keep:
        x = parent.get(q); hops = 0
        while x is not None and x in keep and size.get(x, 0) < TOPIC_MIN and hops < 40:
            x = parent.get(x); hops += 1
        topic[q] = x if (x is not None and x in keep) else field_of[q]

    # ---------- edges ----------
    log("edges")
    edges = {}
    def add(a, b, t, pred=None, src="wikidata"):
        if a == b or a not in keep or b not in keep: return
        if t == "c" and a > b: a, b = b, a
        edges.setdefault((a, b, t, pred), src)
    rows = st.execute("SELECT s, p, o FROM cl")
    for s, p, o in rows:
        if p in BROADER_PROPS: add(s, o, "b")
        elif p in CONTRAST_PROPS: add(s, o, "c")
        elif p == "P31" or p == "P136":
            if o in keep and inst_count.get(o, 0) <= HUB_INSTANCES and kind.get(o) == "concept": add(s, o, "e")
        elif p == "P366": add(o, s, "u")
        elif p == "P2283": add(s, o, "u")
        elif p in ASSOC:
            role, pred = ASSOC[p]
            if p == "P276" and kind.get(s) == "event": pred = "发生于"
            if role == "fwd": add(s, o, "r", pred)
            else: add(o, s, "r", pred)
    # placement-tree broader edges (child → parent) where the step was a membership-like claim
    for q in keep:
        p = parent.get(q)
        if p is not None and p in keep and via.get(q) in ("P135", "P2579", "P425", "P101", "P106", "P921", "P17", "P27", "P30"):
            add(q, p, "b", None, "placement")
    log("edges", len(edges))

    # in-degree for rank
    indeg = defaultdict(int)
    for (a, b, t, pred) in edges: indeg[b] += 1

    # ---------- write atlas ----------
    db = sqlite3.connect(out)
    db.executescript("""
    PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA page_size=4096;
    CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE domain(id INTEGER PRIMARY KEY, zh TEXT, sort INTEGER);
    CREATE TABLE field(id INTEGER PRIMARY KEY, domain INTEGER, en TEXT, pseudo INTEGER);
    CREATE TABLE node(id INTEGER PRIMARY KEY, kind TEXT, field INTEGER, topic INTEGER, parent INTEGER, rank REAL,
      zh TEXT, zht TEXT, en TEXT, ja TEXT, mt INTEGER, gloss_zh TEXT, gloss_en TEXT, y0 INTEGER, y1 INTEGER, redirect INTEGER,
      def_zh TEXT, def_en TEXT);
    CREATE TABLE edge(src INTEGER, dst INTEGER, type TEXT, pred TEXT, conf REAL, source TEXT);
    CREATE TABLE name(norm TEXT, node INTEGER, w REAL, t TEXT, PRIMARY KEY(norm, node)) WITHOUT ROWID;
    CREATE TABLE alias(node INTEGER, lang TEXT, text TEXT, norm TEXT, type TEXT, gloss TEXT, PRIMARY KEY(node, lang, norm)) WITHOUT ROWID;
    """)
    db.execute("INSERT INTO meta VALUES ('schema','2')")
    db.execute("INSERT INTO meta VALUES ('built_at',?)", (str(int(time.time() * 1000)),))
    db.execute("INSERT INTO meta VALUES ('source','wikidata latest-all.json.bz2')")
    db.executemany("INSERT INTO domain VALUES (?,?,?)", [(d, n, i) for i, (d, n) in enumerate(domains)])
    db.executemany("INSERT INTO field VALUES (?,?,?,0)", [(q, d, lab) for q, d, lab in fields])
    db.executemany("INSERT INTO field VALUES (?,?,?,1)", [(fid, dom, name) for k, (fid, name, dom) in pseudo_field.items()])
    nb, ab, mb = [], [], []
    for q, j in st.execute("SELECT q, j FROM ent"):
        if q not in keep: continue
        e = loads(j)
        l = e.get("l", {}); d = e.get("d", {}); a = e.get("a", {}); c = e.get("c", {}); sl = e.get("sl", {})
        zh = best_zh(l); zht = best_zht(l, zh); en = l.get("en"); ja = l.get("ja")
        if not zh and sl.get("zhwiki"): zh = T2S.convert(sl["zhwiki"])
        if not ja and sl.get("jawiki"): ja = sl["jawiki"]
        if not en and sl.get("enwiki"): en = sl["enwiki"]
        gz = d.get("zh-hans") or (T2S.convert(d["zh"]) if d.get("zh") else None) or (T2S.convert(d["zh-hant"]) if d.get("zh-hant") else None)
        y0 = c.get("P569") or c.get("P571") or c.get("P580") or c.get("P585") or c.get("P577")
        y1 = c.get("P570") or c.get("P576") or c.get("P582")
        if zht and zh and S2T.convert(zh) == zht: zht = None   # 与运行时简→繁转换一致的不存（渲染层 opencc-js 负责）
        rank = math.log10(1 + nsl.get(q, 0)) + 0.5 * math.log10(1 + indeg.get(q, 0))
        nb.append((q, keep[q], field_of[q], topic[q], parent.get(q), round(rank, 3), zh, zht, en, ja, gz, d.get("en"), y0 if isinstance(y0, int) else None, y1 if isinstance(y1, int) else None))
        seen_norm = set()
        for k in ZH_KEYS:   # 所有中文变体都进名称索引
            if l.get(k):
                n_ = norm(T2S.convert(l[k]))
                if n_ and n_ not in seen_norm: seen_norm.add(n_); mb.append((n_, q, rank + 1.0, "L"))
        for lang, txt in (("zh", zh), ("zht", zht), ("en", en), ("ja", ja)):
            if txt:
                n_ = norm(txt)
                if n_ and n_ not in seen_norm: seen_norm.add(n_); mb.append((n_, q, rank + 1.0, "L"))
        label_norms = set(seen_norm)
        # 别名：extract.py 每种语言变体至多留 8 个（LANGS_L 全部变体）。alias 表全收（与标签同名的不收），
        # 名称索引沿用每变体前 6 个；lang 归并为 zh（简体，含 zh / zh-hans / zh-cn）/ zht（繁体变体）/ en / ja。
        for lang, vs in a.items():
            lg = "zh" if lang in ("zh", "zh-hans", "zh-cn") else "zht" if lang in ("zh-hant", "zh-tw", "zh-hk") else lang
            for i_, v in enumerate(vs):
                if lg == "zh" and lang == "zh": v = T2S.convert(v)
                v = v.strip()
                n_ = norm(v)
                if not n_ or n_ in label_norms: continue
                ab.append((q, lg, v[:200], n_))
                if i_ < 6 and n_ not in seen_norm: seen_norm.add(n_); mb.append((n_, q, rank, None))
        if len(nb) >= 50000:
            db.executemany("INSERT INTO node(id,kind,field,topic,parent,rank,zh,zht,en,ja,gloss_zh,gloss_en,y0,y1) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", nb)
            db.executemany("INSERT OR IGNORE INTO name VALUES (?,?,?,?)", mb)
            db.executemany("INSERT OR IGNORE INTO alias(node,lang,text,norm) VALUES (?,?,?,?)", ab)
            nb, ab, mb = [], [], []
    if nb:
        db.executemany("INSERT INTO node(id,kind,field,topic,parent,rank,zh,zht,en,ja,gloss_zh,gloss_en,y0,y1) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", nb)
        db.executemany("INSERT OR IGNORE INTO name VALUES (?,?,?,?)", mb)
        db.executemany("INSERT OR IGNORE INTO alias(node,lang,text,norm) VALUES (?,?,?,?)", ab)
    db.executemany("INSERT INTO edge VALUES (?,?,?,?,1.0,?)", [(a, b, t, pred, s) for (a, b, t, pred), s in edges.items()])
    log("indexes")
    db.executescript("""
    CREATE INDEX edge_src ON edge(src, type); CREATE INDEX edge_dst ON edge(dst, type);
    CREATE INDEX node_topic ON node(topic); CREATE INDEX node_parent ON node(parent);
    """)
    db.commit()
    stats = {r[0]: r[1] for r in db.execute("SELECT kind, count(*) FROM node GROUP BY kind")}
    stats["edges"] = {r[0]: r[1] for r in db.execute("SELECT type, count(*) FROM edge GROUP BY type")}
    stats["aliases"] = db.execute("SELECT count(*) FROM alias").fetchone()[0]
    db.execute("INSERT INTO meta VALUES ('stats',?)", (json.dumps(stats, ensure_ascii=False),))
    db.commit(); db.execute("VACUUM"); db.close(); st.close(); os.remove(stage_path)
    log("DONE", json.dumps(stats, ensure_ascii=False), f"{os.path.getsize(out)/1e6:.1f} MB")

if __name__ == "__main__":
    main()
