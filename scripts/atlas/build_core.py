# Build the bundled "core" atlas: top-N nodes by rank + parent-chain closure (D315).
# Same schema as the full atlas.sqlite, so electron/atlas.js queries it unchanged.
# Usage: python build_core.py <atlas.sqlite> <out.sqlite> [--top N]   (source is opened read-only)
import argparse, os, sqlite3, sys, time

t0 = time.time()
def log(*a):
    print(f"[{time.time()-t0:6.0f}s]", *a, flush=True)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src"); ap.add_argument("out")
    ap.add_argument("--top", type=int, default=150000)
    a = ap.parse_args()
    if os.path.exists(a.out): os.remove(a.out)
    uri = "file:" + os.path.abspath(a.src).replace("\\", "/") + "?mode=ro"
    db = sqlite3.connect("file:" + os.path.abspath(a.out).replace("\\", "/") + "?mode=rwc", uri=True)
    db.execute("PRAGMA journal_mode=OFF"); db.execute("PRAGMA synchronous=OFF")
    db.execute("ATTACH DATABASE ? AS s", (uri,))
    # schema, copied verbatim (tables first, then indexes)
    rows = db.execute("SELECT type, name, sql FROM s.sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type='index', rowid").fetchall()
    for t, n, sql in rows:
        if t == "table": db.execute(sql)
    db.execute("CREATE TEMP TABLE keep(id INTEGER PRIMARY KEY)")
    db.execute("INSERT INTO keep SELECT id FROM s.node WHERE redirect IS NULL ORDER BY rank DESC LIMIT ?", (a.top,))
    log("top", db.execute("SELECT count(*) FROM keep").fetchone()[0])
    # closure: parents, then topic/field node refs of included nodes, repeated until stable
    # (parents of newly-added topic/field nodes are added too).
    while True:
        before = db.execute("SELECT count(*) FROM keep").fetchone()[0]
        for col in ("parent", "topic", "field"):
            db.execute(f"INSERT OR IGNORE INTO keep SELECT n.{col} FROM s.node n JOIN keep k ON k.id = n.id "
                       f"WHERE n.{col} > 0 AND n.{col} IN (SELECT id FROM s.node)")
        after = db.execute("SELECT count(*) FROM keep").fetchone()[0]
        log("closure", before, "->", after)
        if after == before: break
    # redirects that point to included nodes
    db.execute("INSERT OR IGNORE INTO keep SELECT id FROM s.node WHERE redirect IN (SELECT id FROM keep)")
    ncols = ",".join(r[1] for r in db.execute("PRAGMA s.table_info(node)"))
    db.execute(f"INSERT INTO main.node({ncols}) SELECT {ncols} FROM s.node WHERE id IN (SELECT id FROM keep)")
    mcols = ",".join(r[1] for r in db.execute("PRAGMA s.table_info(name)"))   # schema 2 adds name.t
    db.execute(f"INSERT INTO main.name({mcols}) SELECT {mcols} FROM s.name WHERE node IN (SELECT id FROM keep)")
    if db.execute("SELECT 1 FROM s.sqlite_master WHERE type='table' AND name='alias'").fetchone():   # schema 2 (D318)
        acols = ",".join(r[1] for r in db.execute("PRAGMA s.table_info(alias)"))
        db.execute(f"INSERT INTO main.alias({acols}) SELECT {acols} FROM s.alias WHERE node IN (SELECT id FROM keep)")
    tables = {name for kind, name, _ in rows if kind == "table"}
    image_tables = [table for table in ("img", "img_ext", "img_wp") if table in tables]
    for table in image_tables:
        db.execute(f"INSERT INTO main.{table} SELECT * FROM s.{table} WHERE node IN (SELECT id FROM keep)")
    referenced = " UNION ".join(f"SELECT file FROM main.{table}" for table in image_tables if table != "img_ext")
    if "img_author" in tables and referenced:
        db.execute(f"INSERT INTO main.img_author SELECT * FROM s.img_author WHERE file IN ({referenced})")
    for table in ("person_name", "person_lang"):   # D424
        if table in tables:
            db.execute(f"INSERT INTO main.{table} SELECT * FROM s.{table} WHERE node IN (SELECT id FROM keep)")
    log("node+name+alias copied")
    ecols = ",".join(r[1] for r in db.execute("PRAGMA s.table_info(edge)"))
    # iterate by src to use edge_src index instead of scanning 14M rows with a join
    ids = [r[0] for r in db.execute("SELECT id FROM keep")]
    keepset = set(ids)
    sel = db.execute  # shorthand
    ins = f"INSERT INTO main.edge({ecols}) VALUES ({','.join('?' * len(ecols.split(',')))})"
    si = [c for c in ecols.split(",")].index("dst")
    batch = []
    for i, nid in enumerate(ids):
        for r in sel(f"SELECT {ecols} FROM s.edge WHERE src = ?", (nid,)):
            if r[si] in keepset: batch.append(r)
        if len(batch) >= 50000:
            db.executemany(ins, batch); batch = []
        if i and i % 50000 == 0: log("edges scanned", i)
    if batch: db.executemany(ins, batch)
    for tbl in ("field", "domain", "meta"):
        cols = ",".join(r[1] for r in db.execute(f"PRAGMA s.table_info({tbl})"))
        db.execute(f"INSERT OR REPLACE INTO main.{tbl}({cols}) SELECT {cols} FROM s.{tbl}")
    if image_tables:
        db.execute("INSERT OR REPLACE INTO main.meta VALUES ('images', '1')")
    nn = db.execute("SELECT count(*) FROM main.node").fetchone()[0]
    db.executemany("INSERT OR REPLACE INTO meta(k,v) VALUES (?,?)", [("core", "1"), ("core_top", str(a.top)), ("core_nodes", str(nn))])
    db.commit()
    # indexes after bulk load
    for t, n, sql in rows:
        if t == "index": db.execute(sql)
    db.commit()
    db.execute("DETACH DATABASE s")
    db.execute("VACUUM");
    c = {t: db.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in ("node", "edge", "name", "field", "domain")
         if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (t,)).fetchone()}
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='alias'").fetchone():
        c["alias"] = db.execute("SELECT count(*) FROM alias").fetchone()[0]
    db.close()
    log("DONE", c, f"{os.path.getsize(a.out)/1e6:.1f} MB")

main()
