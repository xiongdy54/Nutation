# Knowledge Atlas quality gates (D318, docs/design/KG-CONCEPT-SENSES.md §4.3). Deterministic, read-only, no AI.
# Usage: python gates.py <atlas.sqlite> [--cases sense_cases.json] [--top N] [--def-kinds concept]
#                        [--max-collision-rate 0.02] [--min-alias-coverage 0.9] [--min-def-coverage 0.9]
#                        [--max-inconsistent 0] [--min-case-pass 1.0] [--min-cases-found 0] [--json report.json]
# Checks:
#   1 collisions   : per language (zh / en / ja label), normalized labels shared by >= 2 nodes where >= 2 of them have no
#                    disambiguating gloss (missing or identical) -> rate = affected nodes / labeled nodes in scope
#   2 alias types  : share of zh/ja/en alias rows (nodes in scope) with a type; per-type shares; invalid type values
#   3 definitions  : share of nodes in scope (kinds --def-kinds) with def_zh / def_en
#   4 consistency  : name.t vs aggregated alias.type for every (node, norm); 'noise' aliases must have no name row
#   5 sense cases  : sense_cases.json expectations (alias type of a node's alias), cases whose node/alias is absent are skipped
# Exit code: 0 all gates pass, 1 some gate failed, 2 usage / file error. Works on any atlas (schema 1 atlases fail 2–4).
import argparse, json, os, re, sqlite3, sys, unicodedata

ALIAS_TYPES = ("syn", "trans", "narrow", "broad", "rel", "split", "noise")
CLASSIFIED_LANGS = ("zh", "ja", "en")     # enrich.py aliastype classifies these; zht variants stay unclassified
# name.t for a (node, norm) whose alias rows (several languages may share one norm) disagree: the most conservative
# non-noise type wins (app side treats anything but syn/trans as "not the same sense"); noise only when all are noise.
AGG_ORDER = ("split", "narrow", "broad", "rel", "trans", "syn")
NORM_RE = re.compile(r"[\s　·・\-_'\"()（）\[\]【】《》〈〉,，.。:：;；!！?？/]+")

def norm(s):  # byte-identical to build_atlas.py / enrich.py / electron/atlas.js norm()
    return NORM_RE.sub("", unicodedata.normalize("NFKC", s).lower())

def agg_type(types):
    """Aggregate the alias.type values of one (node, norm). NULLs are ignored; None if nothing is classified."""
    ts = [t for t in types if t in ALIAS_TYPES]
    if not ts: return None
    if all(t == "noise" for t in ts): return "noise"
    for t in AGG_ORDER:
        if t in ts: return t
    return None

def name_weight(rank, t):
    """name.w for an alias row of type t (KG-CONCEPT-SENSES §4.2); labels are rank + 1 and never pass through here."""
    rank = rank or 0.0
    if t in ("narrow", "broad", "rel", "split"): return round(max(0.0, rank - 3), 3)
    return rank

def cols(db, table):
    return [r[1] for r in db.execute(f"PRAGMA table_info({table})")]

def has_table(db, table):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None

def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser()
    ap.add_argument("atlas")
    ap.add_argument("--cases", default=os.path.join(here, "sense_cases.json"))
    ap.add_argument("--top", type=int, default=0, help="scope: only the top N nodes by rank (0 = all non-redirect nodes)")
    ap.add_argument("--def-kinds", default="concept", help="comma list of node kinds that must have a definition")
    ap.add_argument("--max-collision-rate", type=float, default=0.02)
    ap.add_argument("--min-alias-coverage", type=float, default=0.9)
    ap.add_argument("--min-def-coverage", type=float, default=0.9)
    ap.add_argument("--max-inconsistent", type=int, default=0)
    ap.add_argument("--min-case-pass", type=float, default=1.0, help="pass rate among the cases found in this atlas")
    ap.add_argument("--min-cases-found", type=int, default=0, help="fail if fewer cases than this are present in the atlas")
    ap.add_argument("--json", help="also write the report as JSON to this path")
    a = ap.parse_args()
    if not os.path.exists(a.atlas):
        print("no such atlas:", a.atlas); sys.exit(2)
    db = sqlite3.connect("file:" + os.path.abspath(a.atlas).replace("\\", "/") + "?mode=ro", uri=True)
    db.execute("PRAGMA temp_store=FILE")
    db.execute("CREATE TEMP TABLE scope(id INTEGER PRIMARY KEY, kind TEXT, rank REAL)")
    db.execute("INSERT INTO scope SELECT id, kind, rank FROM node WHERE redirect IS NULL ORDER BY rank DESC" + (" LIMIT ?" if a.top else ""),
               (a.top,) if a.top else ())
    ncols, has_alias = cols(db, "node"), has_table(db, "alias")
    has_t = "t" in cols(db, "name")
    meta = dict(db.execute("SELECT k, v FROM meta").fetchall()) if has_table(db, "meta") else {}
    rep = {"atlas": os.path.abspath(a.atlas), "schema": meta.get("schema"), "scopeNodes": db.execute("SELECT count(*) FROM scope").fetchone()[0], "gates": {}}
    gates = rep["gates"]

    # ---- 1 collisions
    db.execute("CREATE TEMP TABLE lab(lang TEXT, norm TEXT, node INTEGER, gloss TEXT)")
    def lab_rows():
        for i, zh, en, ja, gz, ge in db.execute("SELECT n.id, n.zh, n.en, n.ja, n.gloss_zh, n.gloss_en FROM node n JOIN scope s ON s.id = n.id"):
            for lang, txt, g in (("zh", zh, gz or ge), ("en", en, ge or gz), ("ja", ja, gz or ge)):
                if txt:
                    k = norm(txt)
                    if k: yield (lang, k, i, (g or "").strip() or None)
    db.executemany("INSERT INTO lab VALUES (?,?,?,?)", lab_rows())
    db.execute("CREATE INDEX temp.lab_k ON lab(lang, norm, gloss)")
    labeled = db.execute("SELECT count(DISTINCT node) FROM lab").fetchone()[0]
    # nodes in a group (lang, norm) with >= 2 nodes, whose own gloss is missing or shared with another member
    affected_rows = db.execute("""
      SELECT l.lang, l.norm, l.node FROM lab l JOIN (SELECT lang, norm FROM lab GROUP BY lang, norm HAVING count(*) > 1) g
        ON g.lang = l.lang AND g.norm = l.norm
      WHERE l.gloss IS NULL OR (SELECT count(*) FROM lab o WHERE o.lang = l.lang AND o.norm = l.norm AND o.gloss = l.gloss) > 1
    """).fetchall()
    grp = {}
    for lang, k, node in affected_rows: grp.setdefault((lang, k), set()).add(node)
    bad = {g: v for g, v in grp.items() if len(v) >= 2}
    nodes_bad = set().union(*bad.values()) if bad else set()
    rate = len(nodes_bad) / labeled if labeled else 0.0
    gates["collisions"] = {"groups": len(bad), "nodes": len(nodes_bad), "labeledNodes": labeled, "rate": round(rate, 5),
                           "max": a.max_collision_rate, "ok": rate <= a.max_collision_rate,
                           "examples": [f"{lang}:{k} -> {sorted(v)[:5]}" for (lang, k), v in sorted(bad.items(), key=lambda x: -len(x[1]))[:10]]}

    # ---- 2 alias classification
    if has_alias:
        ph = ",".join("?" * len(CLASSIFIED_LANGS))
        tot = db.execute(f"SELECT count(*) FROM alias al JOIN scope s ON s.id = al.node WHERE al.lang IN ({ph})", CLASSIFIED_LANGS).fetchone()[0]
        by = dict(db.execute(f"SELECT coalesce(al.type,'(null)'), count(*) FROM alias al JOIN scope s ON s.id = al.node WHERE al.lang IN ({ph}) GROUP BY 1", CLASSIFIED_LANGS).fetchall())
        invalid = sum(v for k, v in by.items() if k != "(null)" and k not in ALIAS_TYPES)
        classified = tot - by.get("(null)", 0)
        cov = classified / tot if tot else 1.0
        split_no_gloss = db.execute("SELECT count(*) FROM alias al JOIN scope s ON s.id = al.node WHERE al.type = 'split' AND (al.gloss IS NULL OR trim(al.gloss) = '')").fetchone()[0]
        gates["aliasTypes"] = {"aliases": tot, "classified": classified, "coverage": round(cov, 5), "min": a.min_alias_coverage,
                               "share": {k: round(v / tot, 4) for k, v in sorted(by.items())} if tot else {},
                               "invalidType": invalid, "splitWithoutGloss": split_no_gloss,
                               "ok": cov >= a.min_alias_coverage and invalid == 0}
    else:
        gates["aliasTypes"] = {"ok": False, "error": "no alias table (schema 1 atlas)"}

    # ---- 3 definitions
    kinds = [k.strip() for k in a.def_kinds.split(",") if k.strip()]
    if "def_zh" in ncols and "def_en" in ncols:
        ph = ",".join("?" * len(kinds))
        n, dz, de = db.execute(f"SELECT count(*), count(n.def_zh), count(n.def_en) FROM node n JOIN scope s ON s.id = n.id WHERE n.kind IN ({ph})", kinds).fetchone()
        cz, ce = (dz / n if n else 1.0), (de / n if n else 1.0)
        gates["definitions"] = {"kinds": kinds, "nodes": n, "zh": round(cz, 5), "en": round(ce, 5), "min": a.min_def_coverage,
                                "ok": cz >= a.min_def_coverage and ce >= a.min_def_coverage}
    else:
        gates["definitions"] = {"ok": False, "error": "node has no def_zh/def_en columns (schema 1 atlas)"}

    # ---- 4 name.t vs alias.type
    if has_alias and has_t:
        db.execute("CREATE TEMP TABLE agg(node INTEGER, norm TEXT, t TEXT, PRIMARY KEY(norm, node)) WITHOUT ROWID")
        def agg_rows():
            cur, ts = None, []
            for node, k, t in db.execute("SELECT node, norm, type FROM alias ORDER BY node, norm"):
                if (node, k) != cur:
                    if cur is not None: yield (cur[0], cur[1], agg_type(ts))
                    cur, ts = (node, k), []
                ts.append(t)
            if cur is not None: yield (cur[0], cur[1], agg_type(ts))
        db.executemany("INSERT INTO agg VALUES (?,?,?)", agg_rows())
        tl = ",".join("'%s'" % t for t in ALIAS_TYPES)
        bad_t = db.execute(f"SELECT count(*) FROM name WHERE t IS NOT NULL AND t != 'L' AND t NOT IN ({tl})").fetchone()[0]
        # name rows of an alias (labels skipped: an alias may share its norm with another label variant) whose t differs from
        # the aggregated alias type, or that should not exist (noise). Aliases without a name row are fine (per-language cap).
        q = """FROM agg g JOIN name n ON n.norm = g.norm AND n.node = g.node
               WHERE n.t IS NOT 'L' AND (g.t = 'noise' OR n.t IS NOT g.t)"""
        incons = db.execute("SELECT count(*) " + q).fetchone()[0]
        ex = [f"Q{node} {k}: name.t={nt} alias={gt}" for node, k, nt, gt in db.execute("SELECT g.node, g.norm, n.t, g.t " + q + " LIMIT 10")]
        gates["consistency"] = {"inconsistent": incons + bad_t, "invalidNameT": bad_t, "max": a.max_inconsistent,
                                "examples": ex, "ok": incons + bad_t <= a.max_inconsistent}
    else:
        gates["consistency"] = {"ok": False, "error": "missing alias table or name.t column (schema 1 atlas)"}

    # ---- 5 sense cases
    cases = json.load(open(a.cases, encoding="utf-8")) if a.cases and os.path.exists(a.cases) else []
    if isinstance(cases, dict): cases = cases.get("cases", [])
    res, found, passed = [], 0, 0
    for c in cases:
        r = {"id": c.get("id"), "alias": c["alias"], "expect": c["expect"]}
        node = c.get("q")
        if isinstance(node, str): node = int(node.lstrip("Qq"))
        if node is None:
            col = c.get("labelLang", "en")
            if col not in ("zh", "en", "ja"): raise SystemExit(f"case {c.get('id')}: labelLang must be zh/en/ja")
            want = norm(c["label"])
            best = None
            for i, txt, rk in db.execute(f"SELECT id, {col}, rank FROM node WHERE redirect IS NULL AND {col} = ? COLLATE NOCASE", (c["label"],)):
                if norm(txt) == want and (best is None or rk > best[1]): best = (i, rk)
            node = best[0] if best else None
        if node is None or not has_alias:
            r["status"] = "absent-node"; res.append(r); continue
        r["node"] = f"Q{node}"
        types = [t for (t,) in db.execute("SELECT type FROM alias WHERE node = ? AND norm = ?" + (" AND lang = ?" if c.get("lang") else ""),
                                          (node, norm(c["alias"])) + ((c["lang"],) if c.get("lang") else ()))]
        if not types:
            r["status"] = "absent-alias"; res.append(r); continue
        found += 1
        got = agg_type(types)
        exp = c["expect"] if isinstance(c["expect"], list) else [c["expect"]]
        r["got"] = got
        r["status"] = "pass" if got in exp else "fail"
        passed += r["status"] == "pass"
        res.append(r)
    pr = passed / found if found else 1.0
    gates["senseCases"] = {"cases": len(cases), "found": found, "passed": passed, "passRate": round(pr, 4), "min": a.min_case_pass,
                           "minFound": a.min_cases_found, "results": res, "ok": pr >= a.min_case_pass and found >= a.min_cases_found}

    ok = all(g["ok"] for g in gates.values())
    rep["ok"] = ok
    sys.stdout.reconfigure(encoding="utf-8")
    for name_, g in gates.items():
        brief = {k: v for k, v in g.items() if k not in ("results", "examples")}
        print(("PASS " if g["ok"] else "FAIL ") + name_, json.dumps(brief, ensure_ascii=False))
        for e in g.get("examples", [])[:5]: print("     ", e)
        for r in g.get("results", []):
            if r["status"] != "pass": print("     ", json.dumps(r, ensure_ascii=False))
    print("GATES", "PASS" if ok else "FAIL")
    if a.json:
        with open(a.json, "w", encoding="utf-8") as f: json.dump(rep, f, ensure_ascii=False, indent=1)
    sys.exit(0 if ok else 1)

if __name__ == "__main__":
    main()
