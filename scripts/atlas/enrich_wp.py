# 全谱中心化增密（v49.155 / D324，设计 docs/design/KG-ATLAS-DELIVERY-ENRICH.md §4、数据源 KG-ATLAS-ENRICH-SOURCES.md）。
# 从维基百科小分类、维基百科「参见」段、ConceptNet 抽联想型候选对，AI 依维基原文判关系类型或 none（引文须是原文子串，三票取多数），
# 结果写旁路库（work.sqlite）；`python enrich.py merge <atlas> <work>` 把判定为非 none 的写成情境层 r 边（带 pred、edge.source）。
# 只进情境层，绝不写骨架（b / e / p / c / u）。全部阶段可续跑（同一旁路库重跑从断点续上）。
#
#   python enrich_wp.py titles   <atlas> <work> [--extract-dir DIR]
#       名称索引：全谱节点标签 → 唯一节点（同名多节点不收）；给了 extract.py 的输出目录时再收站点链接标题（最稳）。
#   python enrich_wp.py cats     <atlas> <work> --lang en --categorylinks F --linktarget F --page F [--page-props F]
#                                [--p301 F] [--max-members 200]
#       分类成员 ↔ 分类主题条目（wp-cat）。成员数 > max-members 的分类、隐藏分类（page_props hiddencat）、维护类分类排除；
#       分类须对上一个全谱节点：--p301（TSV「分类 Q 号<TAB>主题 Q 号」，需 page_props 给出分类页 Q 号）优先，否则分类名 = 条目名。
#   python enrich_wp.py cn       <atlas> <work> --assertions F [--min-weight 2.0] [--rels RelatedTo,UsedFor,SymbolOf,SimilarTo]
#       ConceptNet（CC BY-SA 4.0，须署名）：zh / en / ja 两端都唯一命中全谱标签、权重 ≥ 阈值的（cn）。
#   python enrich_wp.py wikitext <atlas> <work> --lang en --xml F|URL [--index F|URL] [--top N]
#       pages-articles(-multistream) 转储：存导语原文（AI 判类型的依据）、「参见」段内链（wp-seealso）、正文中提到候选对端的句子。
#       给了 --index（multistream 索引）时只取含目标页的 bz2 流（本地 seek 或 HTTP Range），目标 = rank 前 N（默认 150000）
#       + 候选对里还没有原文的端点；不给索引时顺序流式读完整个文件。
#   python enrich_wp.py judge    <atlas> <work> [--limit N] [--dry-run]
#       AI 判类型：每对给维基原文，三票取多数；引文不是原文子串的票作废；结果写 wpj 表（type='none' 的合并时丢弃）。
# --dry-run：不调网关，确定性桩回答（原文里含「【stub:none】」→ none，含「【stub:badquote】」→ 捏造引文；其余判 associated）。
#   桩结果在 wpj 里记 stub=1：随后的正式 judge 先删掉它们重判；enrich.py merge 遇到 stub 行拒绝合并（除非加 --allow-stub）。
# 推荐顺序：titles → cats（每种语言）→ cn → wikitext（每种语言）→ judge → enrich.py merge。cats / cn 之后跑 wikitext 才会顺带取到候选端点的原文。
# 统一解析器：所有「页 id / 页标题 / 链接目标 / 分类成员 / 分类主题」→ 全谱节点都只走 NodeResolver；名字映射只在解析器内部调用。
#   否决直接由 page_props（pp）+ page 表缓存（pagecache）推导：pp 给的 Q 不在全谱 → 否决；重定向页永不按名字映射。
#   ConceptNet 词形也先查同名页（同名页被否决 / 是重定向则不按名字映射）；转储里缺 <id> 的页按标题走链接解析（同一条否决路径）。
#   否决输入的指纹（page_props 文件 + page 表文件：大小与全文件内容的 sha1，1 MB 分块流式读）变了（含首次载入）
#   就一次性作废全部派生数据（cand / wptext / snip / wpj 与各阶段完成标记，见 purge_all_derived），只保留原样载入的输入；
#   重跑同一个文件不作废。改写 page_props 后才需重跑 cats → cn → wikitext → judge。
#   旧旁路库若已有 cats 阶段标记却没有任何 veto_fp 记录（指纹是后加的），新指纹会被误当首次载入、旧 pp / pagecache
#   会留在新指纹下：cats 直接拒绝运行，要求换新旁路库。
#   cats 先把 --page 原子载入 pagecache 再载入 --page-props，因此 cats 在载入 page_props 之后中断，wikitext 仍能正确否决而不误挂名字。
import argparse, bz2, csv, gzip, hashlib, html, json, os, re, sqlite3, sys, threading, urllib.request, zlib
from concurrent.futures import ThreadPoolExecutor, as_completed

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from enrich import call, last_json, log, norm, THREADS

LANGS = ("zh", "en", "ja")
# 同一对出自多个来源时 edge.source 取最靠前的；user-agg（D325 匿名汇总确认）最低优先级：
# 它不是页面名映射的产物，混合来源的对仍记 wp / cn 来源，只有仅 user-agg 的对才记 user-agg。
SOURCES = ("wp-seealso", "wp-cat", "cn", "user-agg")
MAX_MEMBERS = 200
CN_RELS = ("RelatedTo", "UsedFor", "SymbolOf", "SimilarTo")
CN_MIN_WEIGHT = 2.0
DEFAULT_TOP = 150000
LEAD_MAX, SNIP_MAX, SNIPS_PER_PAIR, TEXT_BUDGET = 800, 300, 2, 2600
WP_BATCH = int(os.environ.get("ATLAS_WP_BATCH", "8"))
WP_MAXTOK = int(os.environ.get("ATLAS_WP_MAXTOK", "4000"))
csv.field_size_limit(1 << 30)

# 关系类型 → (pred, 有向)。有向类型的 from=A 表示「A —pred→ B」。只进情境层 r，不进骨架。
TYPES = {
    "symbol_of": ("象征", True),
    "used_for": ("用于", True),
    "causes": ("导致", True),
    "influenced": ("影响", True),
    "example_of": ("实例", True),
    "associated": ("相关", False),
}
SEEALSO = {"see also", "参见", "參見", "参看", "參看", "另见", "另見", "相关条目", "相關條目", "关联条目", "關聯條目",
           "関連項目", "関連記事", "関連事項", "関連人物"}
NS_PREFIX = {"file", "image", "category", "wikipedia", "wp", "portal", "help", "template", "special", "talk", "user", "draft",
             "module", "mediawiki", "wikt", "wiktionary", "commons", "s", "q", "n", "b", "v", "voy", "species", "wikisource",
             "文件", "檔案", "档案", "图像", "圖像", "分类", "分類", "维基百科", "維基百科", "主题", "主題", "帮助", "幫助", "模板",
             "ファイル", "画像", "カテゴリ", "ウィキペディア", "ポータル", "ヘルプ", "テンプレート", "プロジェクト"}
# 维护类 / 管理类分类（标题模式；隐藏分类另由 page_props hiddencat 排除）
MAINT_RE = re.compile(r"(?i)(wikipedia|wikidata|wikiproject|\barticles?\b|\bpages?\b|\bstubs?\b|\bcs1\b|webarchive|short description"
                      r"|use (dmy|mdy) dates|\bredirects?\b|disambiguation|\btemplates?\b|\bdrafts?\b|维基|維基|条目|條目|页面|頁面|小作品"
                      r"|消歧义|消歧義|模板|ウィキ|記事|スタブ|曖昧さ回避|ページ|出典|テンプレート)")

try:
    import opencc
    _T2S = opencc.OpenCC("t2s").convert
except Exception:
    _T2S = lambda s: s

def tkey(lang, title):
    """维基标题的规范键：下划线 → 空格，首字母大写（三种语言的维基都是首字母不分大小写）。"""
    t = title.replace("_", " ").strip()
    return t[:1].upper() + t[1:]

def lnorm(lang, text):
    return norm(_T2S(text) if lang == "zh" else text)

def open_text(path):
    if path.endswith(".gz"): return gzip.open(path, "rt", encoding="utf-8", errors="replace", newline="")
    if path.endswith(".bz2"): return bz2.open(path, "rt", encoding="utf-8", errors="replace", newline="")
    return open(path, encoding="utf-8", errors="replace", newline="")

# ------------------------------------------------------------------ work DB
def work_db(path):
    w = sqlite3.connect(path, check_same_thread=False)
    w.executescript("""
    CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS stage_done(k TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS lab(norm TEXT PRIMARY KEY, q INTEGER) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS title_q(lang TEXT, title TEXT, q INTEGER, PRIMARY KEY(lang, title)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS title_q_q ON title_q(q);
    CREATE TABLE IF NOT EXISTS pp(lang TEXT, page INTEGER, q INTEGER, hidden INTEGER, PRIMARY KEY(lang, page)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS pg(lang TEXT, page INTEGER, q INTEGER, PRIMARY KEY(lang, page)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS veto(lang TEXT, title TEXT, PRIMARY KEY(lang, title)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS pagecache(lang TEXT, page INTEGER, ns INTEGER, title TEXT, redirect INTEGER, PRIMARY KEY(lang, page)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS pagecache_title ON pagecache(lang, title);
    CREATE TABLE IF NOT EXISTS cpage(lang TEXT, title TEXT, page INTEGER, PRIMARY KEY(lang, title)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS lt(lang TEXT, id INTEGER, title TEXT, PRIMARY KEY(lang, id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS clc(lang TEXT, target TEXT, n INTEGER, PRIMARY KEY(lang, target)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS clm(lang TEXT, target TEXT, q INTEGER);
    CREATE INDEX IF NOT EXISTS clm_t ON clm(lang, target);
    CREATE TABLE IF NOT EXISTS cand(a INTEGER, b INTEGER, source TEXT, lang TEXT, ctx TEXT, PRIMARY KEY(a, b, source, lang)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS cand_b ON cand(b);
    CREATE TABLE IF NOT EXISTS wptext(lang TEXT, q INTEGER, title TEXT, text TEXT, PRIMARY KEY(lang, q)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS snip(lang TEXT, a INTEGER, b INTEGER, text TEXT);
    CREATE INDEX IF NOT EXISTS snip_ab ON snip(a, b);
    CREATE TABLE IF NOT EXISTS wt_done(lang TEXT, title TEXT, PRIMARY KEY(lang, title)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS wpj(a INTEGER, b INTEGER, source TEXT, type TEXT, dir TEXT, pred TEXT, conf REAL, quote TEXT, votes TEXT,
                                   stub INTEGER DEFAULT 0, PRIMARY KEY(a, b)) WITHOUT ROWID;
    """)
    if "stub" not in {r[1] for r in w.execute("PRAGMA table_info(wpj)")}:
        w.execute("ALTER TABLE wpj ADD COLUMN stub INTEGER DEFAULT 0")
        w.execute("UPDATE wpj SET stub = 1 WHERE EXISTS (SELECT 1 FROM meta WHERE k = 'dry_run' AND v = '1')"); w.commit()
    # 旧旁路库迁移：cand / snip 早期没有 lang 列，补上（旧行 lang 为 NULL，只作来源标注）。
    for tab in ("cand", "snip"):
        if "lang" not in {r[1] for r in w.execute(f"PRAGMA table_info({tab})")}:
            w.execute(f"ALTER TABLE {tab} ADD COLUMN lang TEXT")
    return w

def done(w, k): return w.execute("SELECT 1 FROM stage_done WHERE k = ?", (k,)).fetchone() is not None
def mark(w, k): w.execute("INSERT OR IGNORE INTO stage_done VALUES (?)", (k,)); w.commit()

def mapver(w, lang):
    r = w.execute("SELECT v FROM meta WHERE k = ?", (f"mapver:{lang}",)).fetchone()
    try: return int(r[0]) if r else 0
    except (TypeError, ValueError): return 0

def bump_mapver(w, langs):
    """名字映射的输入（title 索引 / page 表缓存 / page_props）变了就 +1，让旧 pg 缓存自动失效。"""
    for lang in langs:
        w.execute("INSERT INTO meta(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
                  (f"mapver:{lang}", str(mapver(w, lang) + 1)))

def pg_ready(w, lang):
    """pg 只是缓存：cats:page 完成且版本与当前名字映射输入一致时才可用；正确性不依赖它。"""
    if not done(w, f"cats:page:{lang}"): return False
    r = w.execute("SELECT v FROM meta WHERE k = ?", (f"pgver:{lang}",)).fetchone()
    try: return bool(r) and int(r[0]) == mapver(w, lang)
    except (TypeError, ValueError): return False

class Atlas:
    def __init__(self, path):
        self.db = sqlite3.connect(f"file:{path}?mode=ro", uri=True, check_same_thread=False)
        self.lock = threading.Lock()
    def linked(self, x, y):
        with self.lock:
            return self.db.execute("SELECT 1 FROM edge WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?) LIMIT 1", (x, y, y, x)).fetchone() is not None
    def has(self, q):
        with self.lock:
            return self.db.execute("SELECT 1 FROM node WHERE id = ?", (q,)).fetchone() is not None
    def info(self, q):
        with self.lock:
            r = self.db.execute("SELECT zh, en, ja, gloss_zh, gloss_en, rank FROM node WHERE id = ?", (q,)).fetchone()
        return r or (None, None, None, None, None, 0.0)

class Mapper:
    """(语言, 维基标题 / 词) → 全谱节点：先查站点链接标题，再查唯一标签。
    只允许 NodeResolver 调用（名字映射的唯一入口）；其它代码一律走解析器。"""
    def __init__(self, w):
        self.w = w
    def lookup(self, lang, title, titles=True):
        if not title: return None
        if titles:
            r = self.w.execute("SELECT q FROM title_q WHERE lang = ? AND title = ?", (lang, tkey(lang, title))).fetchone()
            if r: return r[0]
        k = lnorm(lang, title)
        if not k: return None
        r = self.w.execute("SELECT q FROM lab WHERE norm = ?", (k,)).fetchone()
        return r[0] if r and r[0] > 0 else None

def add_cand(w, at, x, y, source, lang, ctx):
    """候选对：两端都是全谱节点、不同、全谱里还没有任何边相连。a < b。返回是否新收。"""
    if x is None or y is None or x == y: return False
    a, b = min(x, y), max(x, y)
    if at.linked(a, b): return False
    cur = w.execute("INSERT OR IGNORE INTO cand(a, b, source, lang, ctx) VALUES (?,?,?,?,?)", (a, b, source, lang, (ctx or "")[:200]))
    return cur.rowcount > 0

class NodeResolver:
    """唯一的「页 id / 页标题 / 链接目标 / 分类成员 / 分类主题 / ConceptNet 词」→ 全谱节点 解析器。

    否决（veto）直接从持久输入推导，不依赖任何可被中断重建的阶段表：
      pp（page_props：页 → Wikidata Q 号）+ pagecache（page 表：页 id ↔ 标题 / 是否重定向）
      + titles 阶段的名字索引（title_q / lab）。
    解析顺序（对 (lang, title) 或 (lang, page_id)）：
      a. pp 给了该页 Q 号：Q 在全谱 → 返回 Q；否则 → None（否决，绝不回落到名字映射）；
      b. 该标题是重定向页 → None（重定向页永不按名字映射）；
      c. 否则按名字映射（站点链接标题 → 唯一标签）。
    页 id 缺失（转储里没有 <id>）时按页标题走 link()：同名页的 pp 否决 / 重定向同样生效。
    ConceptNet 词形（term）只按唯一标签匹配，但同名页被否决 / 是重定向时同样返回 None。
    名字映射函数 Mapper.lookup 只在本类里调用一次；pg / veto 表如保留只是缓存，正确性不依赖它们。
    """
    def __init__(self, at, w):
        self.at, self.w = at, w
        self.mapper = Mapper(w)
        self._pgd, self._ready = {}, {}

    # ---- 名字映射的唯一调用点 ----
    def raw_name(self, lang, title, titles=True):
        return self.mapper.lookup(lang, title, titles)

    # ---- 持久输入 ----
    def pp_row(self, lang, pid):
        return self.w.execute("SELECT q, hidden FROM pp WHERE lang = ? AND page = ?", (lang, pid)).fetchone()

    def pp_q(self, lang, pid):
        r = self.pp_row(lang, pid)
        return r[0] if r else None

    def _page_row(self, lang, pid):
        return self.w.execute("SELECT ns, title, redirect FROM pagecache WHERE lang = ? AND page = ?", (lang, pid)).fetchone()

    def category_page(self, lang, title):
        # INDEXED BY：不加时规划器为省排序按主键 (lang, page) 扫整个语言分区（zh 每次 0.3 s，74 万分类要 60+ 小时）
        r = self.w.execute("SELECT page FROM pagecache INDEXED BY pagecache_title WHERE lang = ? AND title = ? AND ns = 14 ORDER BY page LIMIT 1",
                           (lang, tkey(lang, title))).fetchone()
        return r[0] if r else None

    # ---- 解析 ----
    def page(self, lang, pid, title=None, use_cache=True):
        """页 id → 节点。pg 缓存可用时直接查它（只是加速）；否则从 pp + pagecache 现推。
        页 id 缺失（转储里没有 <id>）时不许盲按名字映射：改走 link()，按页标题应用 pp 否决 / 重定向。"""
        if pid is None:
            return self.link(lang, title) if title else None
        if use_cache and self.page_cache_ready(lang):
            return self._pg(lang).get(pid)
        r = self.pp_row(lang, pid)
        if r is not None and r[0] is not None:
            return r[0] if self.at.has(r[0]) else None      # pp 给了 Q 号：不在全谱即否决
        row = self._page_row(lang, pid)
        if row is not None:
            if row[2]: return None                          # 重定向页不按名字映射
            if title is None: title = row[1]
        if title is None: return None
        return self.raw_name(lang, title)

    def page_known(self, lang, pid, title):
        """已知页表行（非重定向、标题已给）时的页 id 解析：只查 pp，再按名字映射。"""
        r = self.pp_row(lang, pid)
        if r is not None and r[0] is not None:
            return r[0] if self.at.has(r[0]) else None
        return self.raw_name(lang, title)

    def link(self, lang, title):
        """链接目标（只有标题）→ 节点：同名条目页被 page_props 否决 / 是重定向时不按名字猜。"""
        if not title: return None
        key = tkey(lang, title)
        rows = self.w.execute("SELECT page, ns, redirect FROM pagecache INDEXED BY pagecache_title WHERE lang = ? AND title = ? ORDER BY ns", (lang, key)).fetchall()
        target = next((r for r in rows if r[1] == 0), rows[0] if rows else None)
        if target is not None:
            r = self.pp_row(lang, target[0])
            if r is not None and r[0] is not None:
                return r[0] if self.at.has(r[0]) else None
            if target[2]: return None
        return self.raw_name(lang, title)

    def topic(self, lang, title):
        """分类名 → 分类主题节点（无 P301 时的回退）：同名条目页被否决时整条分类不许按名字挂靠。"""
        if not title: return None
        key = tkey(lang, title)
        rows = self.w.execute("SELECT page, ns, redirect FROM pagecache INDEXED BY pagecache_title WHERE lang = ? AND title = ? ORDER BY ns", (lang, key)).fetchall()
        for pid, _, _ in rows:                              # 任一与分类同名的页被 page_props 否决 → 否决
            r = self.pp_row(lang, pid)
            if r is not None and r[0] is not None and not self.at.has(r[0]): return None
        target = next((r for r in rows if r[1] == 14), rows[0] if rows else None)
        if target is not None:
            r = self.pp_row(lang, target[0])
            if r is not None and r[0] is not None:
                return r[0] if self.at.has(r[0]) else None
            if target[2]: return None
        return self.raw_name(lang, title)

    def term(self, lang, term):
        """ConceptNet 词形：通常不是维基页，先查同名页——被 pp 否决 / 是重定向则不按名字映射；否则只按唯一标签匹配。"""
        if not term: return None
        rows = self.w.execute("SELECT page, ns, redirect FROM pagecache INDEXED BY pagecache_title WHERE lang = ? AND title = ? ORDER BY ns",
                              (lang, tkey(lang, term))).fetchall()
        target = next((r for r in rows if r[1] == 0), rows[0] if rows else None)
        if target is not None:
            r = self.pp_row(lang, target[0])
            if r is not None and r[0] is not None:
                return r[0] if self.at.has(r[0]) else None
            if target[2]: return None
        return self.raw_name(lang, term, titles=False)

    # ---- pg 缓存（纯缓存） ----
    def page_cache_ready(self, lang):
        if lang not in self._ready: self._ready[lang] = pg_ready(self.w, lang)
        return self._ready[lang]

    def _pg(self, lang):
        if lang not in self._pgd:
            self._pgd[lang] = dict(self.w.execute("SELECT page, q FROM pg WHERE lang = ?", (lang,)).fetchall())
        return self._pgd[lang]

# ------------------------------------------------------------------ titles
def run_titles(atlas, work, extract_dir=None):
    w = work_db(work)
    a = sqlite3.connect(f"file:{atlas}?mode=ro", uri=True)
    if not done(w, "titles:lab"):
        w.execute("DELETE FROM lab")
        ncols = {r[1] for r in a.execute("PRAGMA table_info(node)")}
        red = "WHERE redirect IS NULL" if "redirect" in ncols else ""
        zht = "zht" if "zht" in ncols else "NULL"
        up = "INSERT INTO lab VALUES (?, ?) ON CONFLICT(norm) DO UPDATE SET q = CASE WHEN lab.q = excluded.q THEN lab.q ELSE -1 END"
        batch = []
        for q, zh, zt, en, ja in a.execute(f"SELECT id, zh, {zht}, en, ja FROM node {red}"):
            ks = {lnorm("zh", zh) if zh else "", lnorm("zh", zt) if zt else "", norm(en) if en else "", norm(ja) if ja else ""}
            batch.extend((k, q) for k in ks if k)
            if len(batch) >= 100000: w.executemany(up, batch); batch = []
        w.executemany(up, batch)
        bump_mapver(w, LANGS)
        mark(w, "titles:lab")
        log("titles: labels", w.execute("SELECT count(*), sum(q < 0) FROM lab").fetchone(), "(rows, ambiguous)")
    if extract_dir and not done(w, "titles:sl"):
        import glob
        w.execute("DELETE FROM title_q")
        ids = {r[0] for r in a.execute("SELECT id FROM node")}
        files = sorted(glob.glob(os.path.join(extract_dir, "items*.jsonl.gz")))
        n = 0
        for fn in files:
            batch = []
            with gzip.open(fn, "rb") as f:
                for line in f:
                    e = json.loads(line)
                    q = int(str(e["id"]).lstrip("Q"))
                    if q not in ids: continue
                    for site, title in (e.get("sl") or {}).items():
                        lang = site[:-4] if site.endswith("wiki") else None
                        if lang in LANGS: batch.append((lang, tkey(lang, title), q))
                    if len(batch) >= 100000: w.executemany("INSERT OR REPLACE INTO title_q VALUES (?,?,?)", batch); n += len(batch); batch = []
            w.executemany("INSERT OR REPLACE INTO title_q VALUES (?,?,?)", batch); n += len(batch)
            log("titles: sitelinks", fn, n)
        bump_mapver(w, LANGS)
        mark(w, "titles:sl")
    w.commit()
    log("titles DONE", w.execute("SELECT count(*) FROM title_q").fetchone()[0], "sitelink titles")

# ------------------------------------------------------------------ SQL dump reader
_TOK = re.compile(r"'(?:[^'\\]|\\.)*'|[^,()';]+|[(),;]", re.S)
_ESC = {"n": "\n", "t": "\t", "r": "\r", "0": "\0", "Z": "\x1a"}
def _val(tok):
    if tok[0] == "'": return re.sub(r"\\(.)", lambda m: _ESC.get(m.group(1), m.group(1)), tok[1:-1], flags=re.S)
    tok = tok.strip()
    if tok == "NULL": return None
    try: return int(tok)
    except ValueError:
        try: return float(tok)
        except ValueError: return tok

def sql_rows(path, *names):
    """流式读 MySQL 转储（.sql / .sql.gz），按建表语句的列名取指定列；缺的列给 None。"""
    cols, idx = [], None
    with open_text(path) as f:
        in_create = in_insert = False
        for line in f:
            if line.startswith("CREATE TABLE"):
                in_create, cols = True, []
                continue
            if in_create:
                m = re.match(r"\s*`(\w+)`", line)
                if m: cols.append(m.group(1))
                elif line.lstrip().startswith(")"):
                    in_create = False
                    idx = [cols.index(n) if n in cols else None for n in names]
                continue
            if line.startswith("INSERT INTO"):
                if idx is None: raise SystemExit(f"{path}: 没有建表语句，无法确定列序")
                body = line[line.index(" VALUES") + 7:]   # 旧格式：同一行接全部行；新格式（2026 起）：VALUES 后换行
                in_insert = not body.rstrip().endswith(";")   # 旧格式整条在一行，以 ; 结束
            elif in_insert and line.startswith("("):    # 新格式：每行一条记录（字符串内换行已转义为 \n）
                body = line                             # 记录行总以 ")," 或 ");" 结尾，字符串里的 ; 不会落在行尾
                if line.rstrip().endswith(";"): in_insert = False
            else:
                in_insert = False
                continue
            row = None
            for m in _TOK.finditer(body):
                t = m.group(0)
                if t == "(": row = []
                elif t == ")":
                    if row is not None: yield tuple(row[i] if i is not None and i < len(row) else None for i in idx)
                    row = None
                elif t in (",", ";"): continue
                elif row is not None: row.append(_val(t))

def qnum(v):
    if v is None: return None
    s = str(v)
    return int(s[1:]) if s[:1] in "Qq" and s[1:].isdigit() else None

# ------------------------------------------------------------------ 否决输入指纹 / 整段作废
FP_CHUNK = 1 << 20   # 流式读块大小（常量内存）

def file_fp(path):
    """输入文件指纹：大小 + 全文件内容的 sha1（1 MB 分块流式读，常量内存）。
    只认内容（与路径无关）：同一个文件重跑指纹相同；文件任何位置被改写都会改变指纹。"""
    st = os.stat(path)
    h = hashlib.sha1()
    h.update(f"{st.st_size}:".encode())
    with open(path, "rb") as f:
        while True:
            chunk = f.read(FP_CHUNK)
            if not chunk: break
            h.update(chunk)
    return h.hexdigest()

def veto_fp(w, lang):
    """存下的否决输入指纹 {"pc": page 表指纹, "pp": page_props 指纹}；没有则 None。"""
    r = w.execute("SELECT v FROM meta WHERE k = ?", (f"veto_fp:{lang}",)).fetchone()
    try:
        d = json.loads(r[0]) if r else None
        return {"pc": str(d.get("pc") or "-"), "pp": str(d.get("pp") or "-")} if isinstance(d, dict) else None
    except (TypeError, ValueError):
        return None

def set_veto_fp(w, lang, fp):
    w.execute("INSERT INTO meta(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
              (f"veto_fp:{lang}", json.dumps(fp, sort_keys=True)))

def purge_all_derived(w):
    """否决输入变了：一次性作废全部派生数据——不分来源、不看语言列。
    清空 wptext / snip / wpj 与 wikitext 完成集 wt_done，删掉 cats:page / cats:cl / cn:* / wikitext* / judge*
    的完成标记；titles、pp、pagecache、lt 等原样载入的输入保留。cn / wikitext / judge 必须重跑。
    cand 只删 wp / cn 来源：user-agg（D325 用户确认）不是页面名映射的产物，保留候选对；但它们的 wpj 判定
    和其它来源一起删掉，judge 会按（重跑 wikitext 后的）原文重新判定。"""
    n = {t: w.execute(f"DELETE FROM {t}").rowcount for t in ("wptext", "snip", "wpj")}
    n["cand"] = w.execute("DELETE FROM cand WHERE source <> 'user-agg'").rowcount
    kept = w.execute("SELECT count(*) FROM cand WHERE source = 'user-agg'").fetchone()[0]
    w.execute("DELETE FROM wt_done")
    w.execute("DELETE FROM stage_done WHERE k LIKE 'cats:page:%' OR k LIKE 'cats:cl:%'"
              " OR k LIKE 'cn:%' OR k LIKE 'wikitext%' OR k LIKE 'judge%'")
    log("cats", "否决输入（page_props / page 表）变了：作废全部派生数据", json.dumps(n), "共", sum(n.values()),
        "行; 保留 user-agg 候选", kept, "行（其判定已删，待重判）; 需重跑 cats / cn / wikitext / judge")

def check_veto_fp_baseline(w):
    """否决指纹是后加的：旧旁路库可能已有 cats 阶段标记（page_props / page 表已载入），却没有任何 veto_fp 记录。
    那样新指纹会被当成首次载入，旧的 pp / pagecache 会原样留在新指纹下（编辑过的输入逃过作废）。检测到就拒绝运行。"""
    if w.execute("SELECT 1 FROM stage_done WHERE k LIKE 'cats:pp:%' OR k LIKE 'cats:pc:%' LIMIT 1").fetchone() \
            and not w.execute("SELECT 1 FROM meta WHERE k LIKE 'veto_fp:%' LIMIT 1").fetchone():
        raise SystemExit("cats：这个旁路库早于否决指纹（已有 cats 阶段完成标记，却没有任何 veto_fp:* 记录）——"
                         "旧的 page_props / page 表数据会留在新指纹下；this side DB predates the veto fingerprint; "
                         "start a new side DB（换一个新的旁路库重跑）")

def run_cats(atlas, work, lang, categorylinks, linktarget, page, page_props=None, p301=None, max_members=MAX_MEMBERS):
    w = work_db(work)
    check_veto_fp_baseline(w)
    at = Atlas(atlas)
    if lang == "zh" and _T2S("運") == "運":
        log("WARNING: 未安装 opencc：zh 繁体标题 / 词形不会转简体，映射覆盖会偏低（pip install opencc）")
    # 0) 否决输入指纹：page_props / page 表任一换过（含首次载入）→ 先作废全部派生数据，再让对应输入重新载入。
    #    同一文件重跑指纹相同，什么都不作废（只在本语言内重算 wp-cat 候选）。
    old = veto_fp(w, lang)
    new = {"pc": file_fp(page), "pp": file_fp(page_props) if page_props else (old or {}).get("pp", "-")}
    if old is not None and old != new:
        for k, diff in ((f"cats:pc:{lang}", old["pc"] != new["pc"]), (f"cats:pp:{lang}", old["pp"] != new["pp"])):
            if diff and done(w, k):
                w.execute("DELETE FROM stage_done WHERE k = ?", (k,))
                log("cats", lang, "输入文件变了：清掉", k, "完成标记，重新载入")
    if old is None or old != new:
        purge_all_derived(w)
        set_veto_fp(w, lang, new)
        w.commit()
    # 1) 持久页表缓存（页 id ↔ 标题 / 是否重定向，ns 0 / 14）。先于 page_props 载入、单事务提交：
    #    即使 cats 在载入 page_props 之后被中断，解析器也能直接从 pp + pagecache 推导否决，不依赖 cats:page。
    if not done(w, f"cats:pc:{lang}"):
        w.execute("DELETE FROM pagecache WHERE lang = ?", (lang,))
        batch = []
        for pid, ns, title, redir in sql_rows(page, "page_id", "page_namespace", "page_title", "page_is_redirect"):
            if title is None or ns not in (0, 14): continue
            batch.append((lang, pid, ns, tkey(lang, str(title)), 1 if redir else 0))
            if len(batch) >= 100000: w.executemany("INSERT OR REPLACE INTO pagecache VALUES (?,?,?,?,?)", batch); batch = []
        w.executemany("INSERT OR REPLACE INTO pagecache VALUES (?,?,?,?,?)", batch)
        bump_mapver(w, [lang])
        mark(w, f"cats:pc:{lang}")            # 插入与完成标记同一事务：要么全有，要么全无
        log("cats", lang, "page table cache", w.execute("SELECT count(*) FROM pagecache WHERE lang = ?", (lang,)).fetchone()[0],
            "pages (ns 0 / 14)")
    if not page_props and not done(w, f"cats:pp:{lang}"):
        log("WARNING: 没给 --page-props：隐藏分类只能靠标题模式（维护类）排除，页 → Q 号只能按标题对应；建议下载 page_props")
    if page_props and not done(w, f"cats:pp:{lang}"):
        w.execute("DELETE FROM pp WHERE lang = ?", (lang,))
        up = """INSERT INTO pp VALUES (?,?,?,?) ON CONFLICT(lang, page) DO UPDATE SET
                q = coalesce(excluded.q, pp.q), hidden = max(pp.hidden, excluded.hidden)"""
        batch, n = [], 0
        for pg_, name, val in sql_rows(page_props, "pp_page", "pp_propname", "pp_value"):   # 流式分批写入，不在内存里攒整表
            if name == "wikibase_item": batch.append((lang, pg_, qnum(val), 0))
            elif name == "hiddencat": batch.append((lang, pg_, None, 1))
            else: continue
            n += 1
            if len(batch) >= 100000: w.executemany(up, batch); batch = []
        w.executemany(up, batch)
        bump_mapver(w, [lang])
        # 派生数据已在第 0 步按指纹整段作废（载入意味着输入变了或首次载入），这里只落原样输入
        mark(w, f"cats:pp:{lang}")
        log("cats", lang, "page_props rows", n)
    rs = NodeResolver(at, w)
    if not done(w, f"cats:page:{lang}"):
        w.execute("DELETE FROM pg WHERE lang = ?", (lang,)); w.execute("DELETE FROM cpage WHERE lang = ?", (lang,))
        w.execute("DELETE FROM veto WHERE lang = ?", (lang,))
        n = m = vetoed = redirects = 0
        bp, bc, bv = [], [], []
        # 页表缓存持久化后，cats:page 只把它解析成 pg 缓存（正确性由解析器从 pp + pagecache 现推）
        for pid, ns, title, redir in w.execute("SELECT page, ns, title, redirect FROM pagecache WHERE lang = ?", (lang,)):
            if ns == 0:
                if redir: redirects += 1; continue        # 重定向页不映射：既不作 pg 名字映射，也不算进分类成员
                q = rs.page_known(lang, pid, title)
                if q is not None:
                    bp.append((lang, pid, q)); n += 1
                elif rs.pp_q(lang, pid) is not None:
                    # page_props 给了 Q 号但不在全谱：记否决行 q = NULL；标题也不许按名字挂靠
                    bp.append((lang, pid, None)); vetoed += 1
                    if rs.raw_name(lang, title) is not None: bv.append((lang, tkey(lang, title)))
            elif ns == 14:
                bc.append((lang, title, pid)); m += 1
            if len(bp) + len(bc) + len(bv) >= 100000:
                w.executemany("INSERT OR REPLACE INTO pg VALUES (?,?,?)", bp); w.executemany("INSERT OR REPLACE INTO cpage VALUES (?,?,?)", bc)
                w.executemany("INSERT OR REPLACE INTO veto VALUES (?,?)", bv); bp, bc, bv = [], [], []
        w.executemany("INSERT OR REPLACE INTO pg VALUES (?,?,?)", bp); w.executemany("INSERT OR REPLACE INTO cpage VALUES (?,?,?)", bc)
        w.executemany("INSERT OR REPLACE INTO veto VALUES (?,?)", bv)
        w.execute("INSERT INTO meta(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
                  (f"pgver:{lang}", str(mapver(w, lang))))       # pg 缓存版本：与当前名字映射输入一致
        mark(w, f"cats:page:{lang}")
        log("cats", lang, "pages mapped to atlas", n, "vetoed by page_props (Q not in atlas)", vetoed,
            "category pages", m, "redirect pages skipped", redirects)
    if linktarget and not done(w, f"cats:lt:{lang}"):
        w.execute("DELETE FROM lt WHERE lang = ?", (lang,))
        w.executemany("INSERT OR REPLACE INTO lt VALUES (?,?,?)",
                      ((lang, i, tkey(lang, str(t))) for i, ns, t in sql_rows(linktarget, "lt_id", "lt_namespace", "lt_title") if ns == 14 and t is not None))
        mark(w, f"cats:lt:{lang}")
        log("cats", lang, "category link targets", w.execute("SELECT count(*) FROM lt WHERE lang = ?", (lang,)).fetchone()[0])
    if not done(w, f"cats:cl:{lang}"):
        w.execute("DELETE FROM clc WHERE lang = ?", (lang,)); w.execute("DELETE FROM clm WHERE lang = ?", (lang,))
        ltt = dict(w.execute("SELECT id, title FROM lt WHERE lang = ?", (lang,)).fetchall())
        cnt, mem = {}, []
        # 新表结构：cl_target_id → linktarget；旧表结构：cl_to 直接是分类名
        for frm, tid, to, typ in sql_rows(categorylinks, "cl_from", "cl_target_id", "cl_to", "cl_type"):
            cat = ltt.get(tid) if tid is not None else (tkey(lang, str(to)) if to is not None else None)
            if cat is None: continue
            cnt[cat] = cnt.get(cat, 0) + 1          # 成员数：全部成员（条目 + 子分类 + 文件）
            if typ in (None, "page"):
                q = rs.page(lang, frm)              # 分类成员也一律走解析器（pp 否决 / 重定向 / 名字映射）
                if q is not None: mem.append((lang, cat, q))
            if len(mem) >= 100000: w.executemany("INSERT INTO clm VALUES (?,?,?)", mem); mem = []
        w.executemany("INSERT INTO clm VALUES (?,?,?)", mem)
        w.executemany("INSERT INTO clc VALUES (?,?,?)", [(lang, k, v) for k, v in cnt.items()])
        mark(w, f"cats:cl:{lang}")
        log("cats", lang, "categories", len(cnt))
    p301m = {}
    if p301:
        with open_text(p301) as f:
            for line in f:
                parts = line.strip().split("\t")
                if len(parts) >= 2 and qnum("Q" + parts[0].lstrip("Qq")) and qnum("Q" + parts[1].lstrip("Qq")):
                    p301m[qnum("Q" + parts[0].lstrip("Qq"))] = qnum("Q" + parts[1].lstrip("Qq"))
    stat = {"small": 0, "big": 0, "hidden": 0, "maint": 0, "no_topic": 0, "cands": 0}
    w.execute("DELETE FROM cand WHERE source = 'wp-cat' AND lang = ?", (lang,))
    for cat, n in w.execute("SELECT target, n FROM clc WHERE lang = ?", (lang,)).fetchall():
        if n > max_members: stat["big"] += 1; continue
        cp = rs.category_page(lang, cat)
        ppr = rs.pp_row(lang, cp) if cp is not None else None
        if ppr and ppr[1]: stat["hidden"] += 1; continue
        if MAINT_RE.search(cat): stat["maint"] += 1; continue
        if ppr and ppr[0] is not None and ppr[0] in p301m:
            topic = p301m[ppr[0]]                    # P301 给了主题就信它：主题不在全谱里的分类直接跳过，不再按分类名猜
            if not at.has(topic): topic = None
        else:
            topic = rs.topic(lang, cat)              # 没有 P301：分类名也走解析器（同名否决页不按名字挂靠）
        if topic is None: stat["no_topic"] += 1; continue
        stat["small"] += 1
        for (q,) in w.execute("SELECT DISTINCT q FROM clm WHERE lang = ? AND target = ?", (lang, cat)).fetchall():
            if add_cand(w, at, q, topic, "wp-cat", lang, cat): stat["cands"] += 1
    w.commit()
    log("cats DONE", lang, json.dumps(stat))

# ------------------------------------------------------------------ cn (ConceptNet)
def cn_term(uri):
    p = uri.split("/")   # /c/en/horse_shoe/n/...
    if len(p) < 4 or p[1] != "c" or p[2] not in LANGS: return None, None
    return p[2], p[3].replace("_", " ")

def run_cn(atlas, work, assertions, min_weight=CN_MIN_WEIGHT, rels=CN_RELS):
    w = work_db(work)
    at = Atlas(atlas)
    rs = NodeResolver(at, w)
    key = f"cn:{os.path.basename(assertions)}:{min_weight}:{','.join(rels)}"
    if done(w, key):
        log("cn: already done", key); return
    w.execute("DELETE FROM cand WHERE source = 'cn'")
    stat = {"rel": 0, "weight": 0, "unmapped": 0, "cands": 0}
    with open_text(assertions) as f:
        for row in csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE):
            if len(row) < 5: continue
            rel = row[1].rsplit("/", 1)[-1] if row[1].startswith("/r/") else None
            if rel not in rels: continue
            (l1, t1), (l2, t2) = cn_term(row[2]), cn_term(row[3])
            if not l1 or not l2: continue
            stat["rel"] += 1
            try: wt = float(json.loads(row[4]).get("weight", 0))
            except Exception: wt = 0.0
            if wt < min_weight: continue
            stat["weight"] += 1
            x, y = rs.term(l1, t1), rs.term(l2, t2)   # 词形只按唯一标签匹配（ConceptNet 词不是维基页，不涉及页否决）
            if x is None or y is None: stat["unmapped"] += 1; continue
            if add_cand(w, at, x, y, "cn", l1, f"{rel} {wt:g}"): stat["cands"] += 1
    w.commit(); mark(w, key)
    log("cn DONE", json.dumps(stat))

# ------------------------------------------------------------------ wikitext (texts + wp-seealso)
HEAD_RE = re.compile(r"^(={2,6})\s*(.*?)\s*\1\s*$", re.M)
LINK_RE = re.compile(r"\[\[\s*:?([^\[\]|#]*)(?:#[^\[\]|]*)?(?:\|[^\[\]]*)?\]\]")
FILE_RE = re.compile(r"\[\[\s*(?:File|Image|ファイル|画像|文件|檔案|档案|图像|圖像|Category|分类|分類|カテゴリ)\s*:[^\[\]]*(?:\[\[[^\]]*\]\][^\[\]]*)*\]\]", re.I)

def strip_wikitext(t):
    t = re.sub(r"<!--.*?-->", "", t, flags=re.S)
    t = re.sub(r"<ref[^>]*/>", "", t)
    t = re.sub(r"<ref[^>]*>.*?</ref>", "", t, flags=re.S)
    prev = None
    while prev != t:
        prev = t
        t = re.sub(r"\{\{[^{}]*\}\}", "", t)
    t = re.sub(r"\{\|.*?\|\}", "", t, flags=re.S)
    t = FILE_RE.sub("", t)
    t = re.sub(r"\[\[([^\[\]|]*)\|([^\[\]]*)\]\]", r"\2", t)
    t = re.sub(r"\[\[([^\[\]]*)\]\]", r"\1", t)
    t = re.sub(r"\[https?://[^\s\]]+\s*([^\]]*)\]", r"\1", t)
    t = re.sub(r"'{2,}", "", t)
    t = re.sub(r"<[^>]+>", "", t)
    t = html.unescape(t)
    t = re.sub(r"^[*#:;]+\s*", "", t, flags=re.M)
    t = re.sub(r"[ \t]+", " ", t)
    return re.sub(r"\n{2,}", "\n", t).strip()

def sections(wt):
    """[(level, heading, start, end)]，end 为下一个同级或更高级标题处。"""
    hs = [(len(m.group(1)), m.group(2), m.start(), m.end()) for m in HEAD_RE.finditer(wt)]
    out = []
    for i, (lv, h, s, e) in enumerate(hs):
        end = next((hs[j][2] for j in range(i + 1, len(hs)) if hs[j][0] <= lv), len(wt))
        out.append((lv, h, e, end))
    return out

def seealso_links(wt):
    links = []
    for lv, h, s, e in sections(wt):
        hk = strip_wikitext(h).strip().lower()
        if hk not in SEEALSO: continue
        for m in LINK_RE.finditer(wt[s:e]):
            t = m.group(1).strip()
            if not t: continue
            if ":" in t and t.split(":", 1)[0].strip().lower() in NS_PREFIX: continue
            links.append(t)
    return links

def lead_text(wt):
    m = HEAD_RE.search(wt)
    return strip_wikitext(wt[:m.start()] if m else wt)

def sentences(text):
    return [s.strip() for s in re.split(r"(?<=[。！？!?])|(?<=\.)\s+|\n", text) if s and s.strip()]

class WikiText:
    def __init__(self, at, w, lang, top_set, seealso_all, rs):
        self.at, self.w, self.lang, self.rs = at, w, lang, rs
        self.top, self.all = top_set, seealso_all
        self.stat = {"pages": 0, "seealso": 0, "snips": 0}
    def names(self, q):
        out = {t for (t,) in self.w.execute("SELECT title FROM title_q WHERE lang = ? AND q = ?", (self.lang, q))}
        col = {"zh": 0, "en": 1, "ja": 2}[self.lang]
        lab = self.at.info(q)[col]
        if lab: out.add(lab)
        return [n for n in out if len(n) >= 2]
    def page(self, q, title, wt):
        lang, w = self.lang, self.w
        w.execute("INSERT OR REPLACE INTO wptext VALUES (?,?,?,?)", (lang, q, title, lead_text(wt)[:LEAD_MAX]))
        if self.all or q in self.top:
            for t in seealso_links(wt):
                if add_cand(w, self.at, q, self.rs.link(lang, t), "wp-seealso", lang, title): self.stat["seealso"] += 1
        # 正文里提到候选对端的句子（AI 判类型的依据）
        others = {(b if a == q else a) for a, b in w.execute("SELECT a, b FROM cand WHERE a = ? OR b = ?", (q, q))}
        if others:
            body = sentences(strip_wikitext(wt))
            for o in others:
                a, b = min(q, o), max(q, o)
                if w.execute("SELECT 1 FROM snip WHERE a = ? AND b = ? AND lang = ? LIMIT 1", (a, b, lang)).fetchone(): continue
                ns = [n.lower() for n in self.names(o)]
                hits = [s for s in body if any(n in s.lower() for n in ns)][:SNIPS_PER_PAIR]
                for s in hits:
                    w.execute("INSERT INTO snip(lang, a, b, text) VALUES (?,?,?,?)", (lang, a, b, s[:SNIP_MAX])); self.stat["snips"] += 1
        w.execute("INSERT OR IGNORE INTO wt_done VALUES (?,?)", (lang, tkey(lang, title)))
        self.stat["pages"] += 1

PAGE_RE = re.compile(r"<page>.*?</page>", re.S)
def parse_page(block):
    import xml.etree.ElementTree as ET
    try: el = ET.fromstring(block)
    except ET.ParseError: return None
    def g(tag):
        x = el.find(tag)
        return x.text if x is not None else None
    tx = el.find("revision/text")
    try: ns = int(g("ns") or 0)
    except ValueError: ns = -1
    pid = g("id")
    return ns, int(pid) if pid and pid.isdigit() else None, g("title") or "", (tx.text if tx is not None else "") or "", el.find("redirect") is not None

def fetch(src, start, end):
    """字节区间 [start, end)；end=None 到文件尾。src 为本地路径或 http(s) URL（Range 请求）。"""
    if src.startswith(("http://", "https://")):
        rng = f"bytes={start}-" + (str(end - 1) if end is not None else "")
        for i in range(5):
            try:
                req = urllib.request.Request(src, headers={"Range": rng, "User-Agent": "nutation-atlas-build/1.0"})
                with urllib.request.urlopen(req, timeout=120) as r:
                    return r.read()
            except Exception:
                import time; time.sleep(3 * (i + 1))
        raise SystemExit(f"Range 下载失败：{src} {rng}（重跑会从断点续上）")
    with open(src, "rb") as f:
        f.seek(start)
        return f.read() if end is None else f.read(end - start)

def index_ranges(index, wanted):
    """流式读 multistream 索引（offset:page_id:title，.txt 或 .txt.bz2，须是本地文件；en 约 2,500 万行），
    只留含目标页的流的字节区间 [(start, end|None)]；wanted(page_id, title) 判定该页是否要取。不把整个索引读进内存。"""
    if index.startswith(("http://", "https://")): raise SystemExit("--index 须是本地文件（先下载索引；--xml 可以是 URL）")
    ranges, cur, cur_hit, total = [], None, False, 0
    with open_text(index) as f:
        for line in f:
            parts = line.rstrip("\n").split(":", 2)
            if len(parts) != 3 or not parts[0].isdigit(): continue
            o = int(parts[0])
            if o != cur:
                if cur is not None and cur_hit: ranges.append((cur, o))
                cur, cur_hit, total = o, False, total + 1
            if not cur_hit and wanted(int(parts[1]) if parts[1].isdigit() else None, parts[2]): cur_hit = True
    if cur is not None and cur_hit: ranges.append((cur, None))
    return ranges, total

def run_wikitext(atlas, work, lang, xml, index=None, top=None):
    if lang == "zh" and _T2S("運") == "運":
        log("WARNING: 未安装 opencc：zh 繁体链接目标不会转简体，映射覆盖会偏低（pip install opencc）")
    w = work_db(work)
    at = Atlas(atlas)
    # 阶段顺序闸门：page_props 已载入却没有 page 表缓存（cats 在载入 page_props 之前就先原子写入 pagecache）。
    # 解析器本身不依赖 cats:page——否决直接从 pp + pagecache 推导；但没有 pagecache 就分不清重定向，宁可停下。
    if not done(w, f"cats:pc:{lang}") and w.execute("SELECT 1 FROM pp WHERE lang = ? LIMIT 1", (lang,)).fetchone():
        raise SystemExit(f"wikitext {lang}：page_props 已载入，但 page 表缓存（cats 阶段）缺失，分不清重定向页。"
                         f"请先跑完 cats（--page 会原子写入页 id ↔ 标题 / 重定向缓存）再跑 wikitext。")
    # 页 → 节点统一走 NodeResolver。cats 跑完且 pg 缓存版本一致时它查 pg（只是加速）；
    # 否则直接从 page_props + pagecache + 名字索引推导，不依赖 cats:page 是否完成。
    rs = NodeResolver(at, w)
    if not rs.page_cache_ready(lang):
        log("WARNING: 这种语言还没跑完 cats（没有 page 表映射）：页 → 节点按 page_props / 页表缓存 / 标题 / 标签现查；建议先跑 cats")
    def page_q(pid, title):
        return rs.page(lang, pid, title)
    # 端点原文按 cand 的全部来源取（wp-seealso / wp-cat / cn / user-agg）：user-agg 对没有页面映射来源，
    # 判定所依据的导语正是这里收的 wptext。
    need = {q for (q,) in w.execute("""SELECT x FROM (SELECT a AS x FROM cand UNION SELECT b FROM cand)
                                       WHERE x NOT IN (SELECT q FROM wptext WHERE lang = ?)""", (lang,))}
    lim = top if top is not None else (DEFAULT_TOP if index else None)
    top_set = {q for (q,) in at.db.execute("SELECT id FROM node ORDER BY rank DESC LIMIT ?", (lim,))} if lim is not None else set()
    wt = WikiText(at, w, lang, top_set, seealso_all=lim is None, rs=rs)
    want = (lambda q: True) if lim is None else (lambda q: q in top_set or q in need)
    doneset = {t for (t,) in w.execute("SELECT title FROM wt_done WHERE lang = ?", (lang,))}
    def handle(block):
        p = parse_page(block)
        if not p: return
        ns, pid, title, text, redirect = p
        if ns != 0 or redirect or tkey(lang, title) in doneset: return
        q = page_q(pid, title)
        if q is None or not want(q): return
        wt.page(q, title, text)
    if index:
        def wanted(pid, t):
            if tkey(lang, t) in doneset: return False
            q = page_q(pid, t)
            return q is not None and want(q)
        ranges, total = index_ranges(index, wanted)
        log("wikitext", lang, "streams to fetch", len(ranges), "of", total)
        for k, (o, end) in enumerate(ranges):
            data = bz2.decompress(fetch(xml, o, end)).decode("utf-8", "replace")
            for m in PAGE_RE.finditer(data): handle(m.group(0))
            w.commit()
            if (k + 1) % 100 == 0: log("wikitext", lang, "streams", k + 1, "/", len(ranges), json.dumps(wt.stat))
    else:
        buf, seen = None, 0
        with open_text(xml) as f:
            for line in f:
                s = line.strip()
                if s.startswith("<page>"): buf = []
                if buf is not None: buf.append(line)
                if s.endswith("</page>") and buf is not None:
                    handle("".join(buf)); buf = None
                    seen += 1
                    if seen % 1000 == 0: w.commit()
    w.commit()
    log("wikitext DONE", lang, json.dumps(wt.stat))

# ------------------------------------------------------------------ judge
JUDGE_SYS = """你在为一份严格的知识图谱补充「联想型」关系。每组给出条目 A、B（名称与一句说明）和若干段维基百科原文（texts）。
只依据给出的原文，判定 A 与 B 的关系，只选一项：
- symbol_of：一方是另一方的象征 / 标志（如四叶草象征好运）；
- used_for：一方用于另一方（用途、目的）；
- causes：一方导致 / 引起另一方；
- influenced：一方影响了另一方（思想、风格、作品上的影响）；
- example_of：一方是另一方的一个典型实例或代表；
- associated：原文明确把两者联系在一起，但不属于上面几种；
- none：原文里看不出两者有直接关系，或只是同属某个领域、同名、偶然并列。
有向的类型用 from 指出关系的起点：from 为 "A" 表示「A 象征 / 用于 / 导致 / 影响 / 是…的实例 B」，为 "B" 则反过来；associated 与 none 不需要 from。
除 none 外必须给 quote：从 texts 里**逐字摘抄**一句能支持该判断的原文（不改字、不翻译、不拼接）；找不到这样的原文就选 none。
宁缺毋滥：拿不准一律 none。
先对每一组用一句话分析，最后一行只输出 JSON：{"items": [{"k": 序号, "type": "...", "from": "A|B|null", "quote": "原文摘抄或 null"}, ...]}，覆盖每一组。"""

def qnorm(s):
    return re.sub(r"[\s　]+", "", str(s or "")).strip("「」『』“”\"'《》")

CJK_KANA = re.compile(r"[぀-ヿ㐀-鿿豈-﫿]")
QUOTE_MIN_CJK, QUOTE_MIN_WORDS = 4, 3

def quote_long_enough(raw):
    """引文最短长度：含汉字 / 假名的 ≥ 4 字（去空白后）；拉丁文字按词数 ≥ 3 个词（单个词如 luck 不算依据）。"""
    raw = str(raw or "").strip()
    if CJK_KANA.search(raw): return len(qnorm(raw)) >= QUOTE_MIN_CJK
    return len(re.findall(r"[^\W_]+", raw)) >= QUOTE_MIN_WORDS

def check_vote(item, texts):
    """一票的校验：封闭类型；非 none 时引文须够长且是某段原文的子串；有向类型取 from。
    返回票面字符串：'none' / '<type>' / '<type>>A' / '<type>>B'；作废返回 'bad'。"""
    if not isinstance(item, dict): return "bad"
    t = str(item.get("type") or "").strip().lower()
    if t == "none": return "none"
    if t not in TYPES: return "bad"
    q = qnorm(item.get("quote"))
    if not quote_long_enough(item.get("quote")) or not any(q in qnorm(x) for x in texts): return "bad"
    if not TYPES[t][1]: return t
    d = str(item.get("from") or "A").strip().upper()
    return f"{t}>{'B' if d == 'B' else 'A'}"

def aggregate(votes):
    """三票取多数：同一票面（类型 + 方向）≥ 2 票才定；否则 None（不定，合并时不收）。'?'（没答）与 'bad'（作废）不计。"""
    valid = [v for v in votes if v not in ("?", "bad")]
    for v in sorted(set(valid)):
        if valid.count(v) >= 2:
            return v, valid.count(v)
    return None, 0

def settled(votes):
    """这一对的判定是否已定、可以入库（入库即不再重判）：已有多数；或三票都答了（含作废票）仍无多数＝真正的不定。
    有票丢失（网关失败 / 回复里漏了这一组，记 '?'）且还没形成多数的不入库，下次续跑重判。"""
    win, _ = aggregate(votes)
    return win is not None or "?" not in votes
def pair_texts(w, a, b):
    texts, used = [], 0
    for lang in LANGS:
        rows = [r[0] for r in w.execute("SELECT text FROM snip WHERE lang = ? AND a = ? AND b = ?", (lang, a, b))]
        rows += [r[0] for q in (a, b) for r in w.execute("SELECT text FROM wptext WHERE lang = ? AND q = ?", (lang, q))]
        for t in rows:
            if t and used + len(t) <= TEXT_BUDGET:
                texts.append(t); used += len(t)
    return texts

def stub_judge(user, vote):
    data = json.loads(user)
    items = []
    for p in data["pairs"]:
        joined = "\n".join(p["texts"])
        if "【stub:none】" in joined: items.append({"k": p["k"], "type": "none"})
        elif "【stub:badquote】" in joined: items.append({"k": p["k"], "type": "associated", "quote": "这句话在原文里根本不存在 fabricated"})
        elif vote == 2: items.append({"k": p["k"], "type": "symbol_of", "from": "A", "quote": p["texts"][0][:24]})
        else: items.append({"k": p["k"], "type": "associated", "quote": p["texts"][0][:24]})
    return "桩推理：略。\n" + json.dumps({"items": items}, ensure_ascii=False)

def has_text(w, a, b):
    if w.execute("SELECT 1 FROM snip WHERE a = ? AND b = ? LIMIT 1", (a, b)).fetchone(): return True
    return w.execute("SELECT 1 FROM wptext WHERE lang IN ('zh','en','ja') AND q IN (?, ?) LIMIT 1", (a, b)).fetchone() is not None

def run_judge(atlas, work, limit=10**9, dry=False):
    w = work_db(work)
    at = Atlas(atlas)
    if dry:
        log("DRY RUN: stub answers, no gateway calls（桩结果记 stub=1；正式 judge 会先清掉它们重判，merge 默认拒收）")
    else:
        k = w.execute("DELETE FROM wpj WHERE stub = 1").rowcount
        w.execute("DELETE FROM meta WHERE k = 'dry_run'"); w.commit()
        if k: log("judge: cleared", k, "stub rows from an earlier --dry-run; they will be judged for real")
    srcs = {}
    for a, b, s in w.execute("SELECT a, b, source FROM cand"):
        srcs.setdefault((a, b), set()).add(s)
    doneset = {(a, b) for a, b in w.execute("SELECT a, b FROM wpj")}
    keys = []
    for (a, b), ss in srcs.items():
        if (a, b) in doneset or at.linked(a, b): continue
        ra, rb = at.info(a)[5] or 0, at.info(b)[5] or 0
        keys.append((-len(ss), -(ra + rb), a, b, next(s for s in SOURCES if s in ss)))
    del srcs, doneset
    keys.sort()
    todo, no_text = [], 0
    for kk in keys:                               # 原文到判的时候再取（job 内），这里只查有没有
        if len(todo) >= limit: break
        if has_text(w, kk[2], kk[3]): todo.append(kk)
        else: no_text += 1                        # 没有维基原文：留待 wikitext 补取后再判
    del keys
    log("judge todo", len(todo), "no text yet (scanned)", no_text)
    lock = threading.Lock()
    def label(q):
        zh, en, ja, gz, ge, _ = at.info(q)
        return {"name": zh or en or ja or f"Q{q}", "gloss": gz or ge or ""}
    def job(batch):
        with lock:
            items = [(a, b, s, pair_texts(w, a, b)) for (_, _, a, b, s) in batch]
        user = json.dumps({"pairs": [{"k": i + 1, "A": label(a), "B": label(b), "texts": tx} for i, (a, b, s, tx) in enumerate(items)]},
                          ensure_ascii=False)
        votes = []
        for v in range(3):
            raw = stub_judge(user, v) if dry else call(JUDGE_SYS, user, WP_MAXTOK)
            out = last_json(raw) or {}
            m = {}
            for it in out.get("items", []) if isinstance(out, dict) else []:
                try: m[int(it["k"]) - 1] = it
                except Exception: pass
            votes.append(m)
        res = []
        for i, (a, b, s, tx) in enumerate(items):
            vs = [check_vote(vm[i], tx) if i in vm else "?" for vm in votes]
            if not settled(vs): continue           # 有票丢失且未成多数：不入库，下次续跑重判
            win, n = aggregate(vs)
            typ, d = (win.split(">") + [None])[:2] if win else (None, None)
            quote = None
            if typ and typ != "none":
                for vm in votes:
                    if i in vm and check_vote(vm[i], tx) == win: quote = str(vm[i].get("quote") or "").strip()[:300]; break
            pred = TYPES[typ][0] if typ in TYPES else None
            res.append((a, b, s, typ, d, pred, round(n / 3, 3) if typ else None, quote, json.dumps(vs, ensure_ascii=False), 1 if dry else 0))
        return res
    batches = [todo[i:i + WP_BATCH] for i in range(0, len(todo), WP_BATCH)]
    n = 0
    ex = ThreadPoolExecutor(1 if dry else THREADS)
    try:
        for fut in as_completed([ex.submit(job, bt) for bt in batches]):
            res = fut.result()
            with lock:
                w.executemany("INSERT OR REPLACE INTO wpj(a, b, source, type, dir, pred, conf, quote, votes, stub) VALUES (?,?,?,?,?,?,?,?,?,?)", res)
                w.commit()                          # 每批即提交：中断（网关连续失败退出、Ctrl-C）最多丢正在跑的几批
                n += 1
                if n % 50 == 0: log("judge batches", n, "/", len(batches))
    except BaseException:
        ex.shutdown(wait=False, cancel_futures=True)
        raise
    ex.shutdown()
    log("judge DONE", dict(w.execute("SELECT coalesce(type, '(undecided)'), count(*) FROM wpj GROUP BY 1").fetchall()))

# ------------------------------------------------------------------ CLI
def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="全谱中心化增密（D324）")
    ap.add_argument("cmd", choices=["titles", "cats", "cn", "wikitext", "judge"])
    ap.add_argument("atlas"); ap.add_argument("work")
    ap.add_argument("--extract-dir"); ap.add_argument("--lang", choices=LANGS)
    ap.add_argument("--categorylinks"); ap.add_argument("--linktarget"); ap.add_argument("--page"); ap.add_argument("--page-props")
    ap.add_argument("--p301"); ap.add_argument("--max-members", type=int, default=MAX_MEMBERS)
    ap.add_argument("--assertions"); ap.add_argument("--min-weight", type=float, default=CN_MIN_WEIGHT)
    ap.add_argument("--rels", default=",".join(CN_RELS))
    ap.add_argument("--xml"); ap.add_argument("--index"); ap.add_argument("--top", type=int)
    ap.add_argument("--limit", type=int, default=10**9); ap.add_argument("--dry-run", action="store_true")
    o = ap.parse_args()
    def need(*ks):
        miss = [k for k in ks if not getattr(o, k.replace("-", "_"))]
        if miss: raise SystemExit(f"{o.cmd} 需要参数：" + " ".join("--" + k for k in miss))
    if o.cmd == "titles": run_titles(o.atlas, o.work, o.extract_dir)
    elif o.cmd == "cats":
        need("lang", "categorylinks", "page")
        run_cats(o.atlas, o.work, o.lang, o.categorylinks, o.linktarget, o.page, o.page_props, o.p301, o.max_members)
    elif o.cmd == "cn":
        need("assertions")
        run_cn(o.atlas, o.work, o.assertions, o.min_weight, tuple(r for r in o.rels.split(",") if r))
    elif o.cmd == "wikitext":
        need("lang", "xml")
        run_wikitext(o.atlas, o.work, o.lang, o.xml, o.index, o.top)
    elif o.cmd == "judge": run_judge(o.atlas, o.work, o.limit, o.dry_run)

if __name__ == "__main__":
    main()
