# Export atlas.sqlite as static gzip-JSON shards for the online lookup client (D315). Format: shard_format.md
# Usage: python export_shards.py <atlas.sqlite> <outdir> [--format 2|1] [--limit-ids N] [--target-kb 160] [--name-prefix 3]
#                                [--max-files 19500] [--checksums] [--force] [--estimate]
#   format 2 (default): size-packed node/edge files (Cloudflare Pages friendly: few files, each ~target-kb gzipped)
#   format 1 (legacy):  fixed id-range shards (--shard 2048), one file per non-empty range
# Streams: nodes/edges are read in id order and packed on the fly; names are bucketed through temp files.
import argparse, bisect, gzip, hashlib, json, os, re, shutil, sqlite3, sys, time, unicodedata, zlib

t0 = time.time()
def log(*a):
    print(f"[{time.time()-t0:6.0f}s]", *a, flush=True)

NORM_RE = re.compile(r"[\s　·・\-_'\"()（）\[\]【】《》〈〉,，.。:：;；!！?？/]+")
def norm(s):  # byte-identical to build_atlas.py norm() / electron/atlas.js norm()
    return NORM_RE.sub("", unicodedata.normalize("NFKC", s).lower())

NODE_COLS = ["id", "kind", "field", "topic", "parent", "rank", "zh", "zht", "en", "ja", "mt", "gloss_zh", "gloss_en", "y0", "y1", "redirect",
             "def_zh", "def_en"]   # def_* = schema 2 (D318); columns missing in the source atlas are skipped (probe_schema)
NAME_T = [False]                 # schema 2: name entries are [node, w, t]; schema 1 atlases export [node, w]

def probe_schema(db):
    have = {r[1] for r in db.execute("PRAGMA table_info(node)")}
    NODE_COLS[:] = [c for c in NODE_COLS if c in have]
    NAME_T[0] = "t" in {r[1] for r in db.execute("PRAGMA table_info(name)")}

def name_rows(db, lim):
    sql = "SELECT norm, node, w, t FROM name WHERE node < ?" if NAME_T[0] else "SELECT norm, node, w FROM name WHERE node < ?"
    for r in db.execute(sql, (lim,)):
        yield r[0], list(r[1:])

def name_obj(grp):
    # grp: norm -> [[node, w(, t)], ...]; each list sorted by w desc then node asc, <= MAX_PER_NORM entries
    return {k: sorted(v, key=lambda x: (-x[1], x[0]))[:MAX_PER_NORM] for k, v in sorted(grp.items())}
MAX_PER_NORM = 10
MAX_FILE_BYTES = 24 * 1024 * 1024  # Cloudflare Pages: 25 MiB per file

def dump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

def write_gz(path, obj, force):
    if not force and os.path.exists(path): return False
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".part"
    with open(tmp, "wb") as raw:
        with gzip.GzipFile(fileobj=raw, mode="wb", compresslevel=9, mtime=0) as gz:  # mtime=0: deterministic bytes
            gz.write(dump(obj))
    os.replace(tmp, path)
    return True

def die(msg):
    log("ABORT:", msg)
    sys.exit(2)

def open_db(src):
    return sqlite3.connect("file:" + os.path.abspath(src).replace("\\", "/") + "?mode=ro", uri=True)

# ------------------------------------------------------------------ shared: name files
def names_phase(db, a, out, lim, P):
    tmpdir = os.path.join(out, ".name-tmp"); done_flag = os.path.join(out, ".name-done")
    if a.force or not os.path.exists(done_flag):
        shutil.rmtree(tmpdir, ignore_errors=True); os.makedirs(tmpdir)
        bufs, nbuf, rows = {}, 0, 0
        def flush():
            nonlocal bufs, nbuf
            for b, lines in bufs.items():
                with open(f"{tmpdir}/{b}.jsonl", "ab") as f: f.write("".join(lines).encode("utf-8"))
            bufs, nbuf = {}, 0
        for k, ent in name_rows(db, lim):
            b = hashlib.sha1(k.encode("utf-8")).hexdigest()[:P]
            bufs.setdefault(b, []).append(json.dumps([k, *ent], ensure_ascii=False, separators=(",", ":")) + "\n")
            nbuf += 1; rows += 1
            if nbuf >= 400000: flush(); log("names", rows)
        flush()
        open(done_flag, "w").write(str(rows))
    else:
        log("name temp phase already done")
    nshards = 0
    for fn in sorted(os.listdir(tmpdir)) if os.path.isdir(tmpdir) else []:
        b = fn[:-6]
        grp = {}
        with open(f"{tmpdir}/{fn}", encoding="utf-8") as f:
            for line in f:
                k, *ent = json.loads(line)
                grp.setdefault(k, []).append(ent)
        obj = name_obj(grp)
        p = f"{out}/name/{b}.json.gz"
        write_gz(p, obj, a.force)
        if a.format == 2 and os.path.getsize(p) > MAX_FILE_BYTES:
            die(f"name/{b}.json.gz is {os.path.getsize(p)} bytes (> 24 MiB); raise --name-prefix")
        nshards += 1
    rows_total = int(open(done_flag).read() or 0)
    shutil.rmtree(tmpdir, ignore_errors=True)
    return nshards, rows_total

# ------------------------------------------------------------------ format 1 (legacy)
def export_v1(a, db, meta, out, lim):
    S, P = a.shard, a.name_prefix
    counts = {"node": 0, "edge": 0, "name": 0, "nodeShards": 0, "nameShards": 0}
    shard_ids = [r[0] for r in db.execute("SELECT DISTINCT id / ? FROM node WHERE id < ? ORDER BY 1", (S, lim))]
    log("node shards", len(shard_ids))
    ncols = ",".join(NODE_COLS)
    for n, sid in enumerate(shard_ids):
        lo, hi = sid * S, min((sid + 1) * S, lim)
        npath, epath = f"{out}/node/{sid}.json.gz", f"{out}/edge/{sid}.json.gz"
        need_n = a.force or not os.path.exists(npath)
        need_e = a.force or not os.path.exists(epath)
        if need_n or need_e:
            nodes = {}
            for r in db.execute(f"SELECT {ncols} FROM node WHERE id >= ? AND id < ? ORDER BY id", (lo, hi)):
                nodes[str(r[0])] = dict(zip(NODE_COLS, r))
            if need_n: write_gz(npath, nodes, True)
            if need_e:
                ed = {k: {"o": [], "i": []} for k in nodes}
                for dst, typ, pred, conf, src, source in db.execute(
                        "SELECT dst, type, pred, conf, src, source FROM edge WHERE src >= ? AND src < ? ORDER BY src, type, dst", (lo, hi)):
                    ed[str(src)]["o"].append([dst, typ, pred, conf, source])
                for src, typ, pred, conf, dst, source in db.execute(
                        "SELECT src, type, pred, conf, dst, source FROM edge WHERE dst >= ? AND dst < ? ORDER BY dst, type, src", (lo, hi)):
                    ed.setdefault(str(dst), {"o": [], "i": []})["i"].append([src, typ, pred, conf, source])
                ed = {k: v for k, v in ed.items() if v["o"] or v["i"]}
                write_gz(epath, ed, True)
        if n and n % 5000 == 0: log("shards", n, "/", len(shard_ids))
    counts["nodeShards"] = len(shard_ids)
    counts["node"] = db.execute("SELECT count(*) FROM node WHERE id < ?", (lim,)).fetchone()[0]
    if a.limit_ids:
        counts["edge"] = db.execute("SELECT count(*) FROM edge WHERE src < ?", (lim,)).fetchone()[0]
    else:
        counts["edge"] = sum(json.loads(meta.get("stats", "{}")).get("edges", {}).values())
    log("node/edge done")
    counts["nameShards"], counts["name"] = names_phase(db, a, out, lim, P)
    files = {}
    for sub in ("node", "edge", "name"):
        d = os.path.join(out, sub)
        if not os.path.isdir(d): continue
        for fn in sorted(os.listdir(d)):
            if fn.endswith(".json.gz"):
                files[f"{sub}/{fn}"] = hashlib.sha256(open(os.path.join(d, fn), "rb").read()).hexdigest()
    man = {"version": meta.get("built_at"), "schema": int(meta.get("schema", 1)), "shard": S, "namePrefix": P, "counts": counts, "files": files}
    with open(f"{out}/manifest.json", "wb") as f: f.write(dump(man))
    log("DONE", counts, "files", len(files))

# ------------------------------------------------------------------ format 2 (size-packed)
class Packer:
    """Streams `"<id>":<json>` members into consecutive gzip files of ~target bytes. File i covers [starts[i], starts[i+1])."""
    def __init__(self, out, sub, target, force, budget, stat_only=False):
        self.dir, self.sub, self.target, self.budget, self.stat_only = os.path.join(out, sub), sub, target, budget, stat_only
        self.prog_path = os.path.join(out, f".progress-{sub}.json")
        self.starts, self.next, self.count, self.done, self.bytes = [], 0, 0, False, 0
        if not stat_only:
            if force:
                shutil.rmtree(self.dir, ignore_errors=True)
                if os.path.exists(self.prog_path): os.remove(self.prog_path)
            os.makedirs(self.dir, exist_ok=True)
            if os.path.exists(self.prog_path):
                p = json.load(open(self.prog_path))
                self.starts, self.next, self.count, self.done = p["starts"], p["next"], p["count"], p["done"]
                self.bytes = p.get("bytes", 0)
        self.comp = None; self.buf = []; self.buflen = 0; self.members = 0; self.last_id = None

    def _open(self, first_id):
        self.comp = zlib.compressobj(9, zlib.DEFLATED, 31)  # gzip container, mtime field 0 -> deterministic
        self.buf = [self.comp.compress(b"{")]; self.buflen = len(self.buf[0]); self.members = 0
        self.start_id = first_id

    def add(self, id_, val):
        if self.comp is None: self._open(id_)
        piece = (b"," if self.members else b"") + b'"%d":' % id_ + val
        c = self.comp.compress(piece)
        if c: self.buf.append(c); self.buflen += len(c)
        self.members += 1; self.count_pending = getattr(self, "count_pending", 0) + 1
        self.last_id = id_
        if self.buflen >= self.target: self.close()

    def close(self):
        if self.comp is None: return
        c = self.comp.compress(b"}") + self.comp.flush()
        self.buf.append(c); self.buflen += len(c)
        size = self.buflen
        if size > MAX_FILE_BYTES: die(f"{self.sub} file starting at id {self.start_id} is {size} bytes (> 24 MiB)")
        self.starts.append(self.start_id); self.count += self.members; self.bytes += size
        if len(self.starts) > self.budget: die(f"{self.sub}: more than {self.budget} files would be needed; raise --target-kb or --max-files")
        if not self.stat_only:
            idx = len(self.starts) - 1
            path = os.path.join(self.dir, f"{idx}.json.gz"); tmp = path + ".part"
            with open(tmp, "wb") as f:
                for b in self.buf: f.write(b)
            os.replace(tmp, path)
            self.next = self.last_id + 1
            self._save()
        self.comp = None; self.buf = []

    def _save(self, done=False):
        if self.stat_only: return
        self.done = self.done or done
        tmp = self.prog_path + ".tmp"
        json.dump({"starts": self.starts, "next": self.next, "count": self.count, "done": self.done, "bytes": self.bytes}, open(tmp, "w"))
        os.replace(tmp, self.prog_path)

    def finish(self):
        self.close(); self._save(done=True)

def groups(cur):
    cid, buf = None, []
    for r in cur:
        if r[0] != cid:
            if buf: yield cid, buf
            cid, buf = r[0], []
        buf.append(r[1:])
    if buf: yield cid, buf

def merge_edges(db, lo, hi):
    """Yield (id, out_list, in_list) in ascending id order for every id with any edge in [lo, hi)."""
    go = groups(db.execute("SELECT src, dst, type, pred, conf, source FROM edge WHERE src >= ? AND src < ? ORDER BY src, type", (lo, hi)))
    gi = groups(db.execute("SELECT dst, src, type, pred, conf, source FROM edge WHERE dst >= ? AND dst < ? ORDER BY dst, type", (lo, hi)))
    o, i = next(go, None), next(gi, None)
    while o is not None or i is not None:
        k = min(x[0] for x in (o, i) if x is not None)
        ol, il = [], []
        if o is not None and o[0] == k:
            ol = sorted(([d, t, p, c, s] for d, t, p, c, s in o[1]), key=lambda e: (e[1], e[0])); o = next(go, None)
        if i is not None and i[0] == k:
            il = sorted(([d, t, p, c, s] for d, t, p, c, s in i[1]), key=lambda e: (e[1], e[0])); i = next(gi, None)
        yield k, ol, il

def node_members(db, lo, hi):
    ncols = ",".join(NODE_COLS)
    for r in db.execute(f"SELECT {ncols} FROM node WHERE id >= ? AND id < ? ORDER BY id", (lo, hi)):
        yield r[0], dump(dict(zip(NODE_COLS, r)))

def edge_members(db, lo, hi):
    for k, ol, il in merge_edges(db, lo, hi):
        yield k, dump({"o": ol, "i": il})

IMAGE_ORDER = {p: i for i, p in enumerate("P5555 P2713 P18 P117 P41 P94 P996 P242 P181 P2716 P3311 P5775 P8592 P1621 P1943 P1944 P8224 P491 P4004 P154 P158 P3030 P109".split())}
LANG_ORDER = {lang: i for i, lang in enumerate(("zh", "en", "ja"))}

def image_tables(db):
    return {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('img','img_wp','img_author')")}

def image_members(db, lo, hi):
    tables = image_tables(db)
    author = "a.author" if "img_author" in tables else "NULL"
    join = " LEFT JOIN img_author a ON a.file = i.file" if "img_author" in tables else ""
    queries = []
    if "img" in tables:
        queries.append(f"SELECT node, prop, ord, i.file, {author}, NULL FROM img i{join} WHERE node >= ? AND node < ?")
    if "img_wp" in tables:
        queries.append(f"SELECT node, 'page_image_free', 0, i.file, {author}, lang FROM img_wp i{join} WHERE node >= ? AND node < ?")
    rows = db.execute(" UNION ALL ".join(queries) + " ORDER BY 1", (lo, hi) * len(queries))
    for node_id, group in groups(rows):
        items = []
        def priority(row):
            prop, ordinal, _, _, lang = row
            return bool(lang), IMAGE_ORDER.get(prop, len(IMAGE_ORDER)), prop, ordinal, LANG_ORDER.get(lang, len(LANG_ORDER)), lang or ""
        seen = set()
        for prop, _, file_name, credit, lang in sorted(group, key=priority):
            if not file_name:
                continue
            file_key = file_name.replace("_", " ")
            if file_key in seen:
                continue
            seen.add(file_key)
            item = {"p": prop, "f": file_name}
            if credit:
                item["a"] = credit
            if lang:
                item.update(s="wp", l=lang)
            items.append(item)
            if len(items) >= 4:
                break
        if items:
            yield node_id, dump(items)

def has_names(db):
    return bool(db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='person_name'").fetchone())

def pname_members(db, lo, hi):
    """D424: {"n": [[text, lang, role(, kana)], ...], "l": langs, "a": accent}; people without a certain name keep only l / a."""
    rows = db.execute("SELECT node, ord, text, lang, role, kana, NULL, NULL FROM person_name WHERE node >= ? AND node < ? "
                      "UNION ALL SELECT node, -1, NULL, NULL, NULL, NULL, langs, accent FROM person_lang WHERE node >= ? AND node < ? ORDER BY 1, 2", (lo, hi, lo, hi))
    for node_id, group in groups(rows):
        item = {}
        for ordinal, text, lang, role, kana, langs, accent in group:
            if ordinal < 0:
                if langs: item["l"] = langs
                if accent: item["a"] = accent
            else:
                item.setdefault("n", []).append([text, lang, role] + ([kana] if kana else []))
        if item:
            yield node_id, dump(item)

def export_v2(a, db, meta, out, lim):
    P, target = a.name_prefix, a.target_kb * 1024
    if target >= MAX_FILE_BYTES: die("--target-kb must be well below 24 MiB")
    name_files = 16 ** P
    budget = a.max_files - name_files - 2  # manifest.json + _headers
    if budget <= 0: die(f"--name-prefix {P} alone needs {name_files} files (> --max-files {a.max_files})")
    pk = {}
    generators = [("node", node_members), ("edge", edge_members)]
    has_images = bool(image_tables(db) & {"img", "img_wp"})
    if has_images:
        generators.append(("img", image_members))
        image_source = dump([meta.get("images_built_at"), os.path.abspath(a.src), os.stat(a.src).st_mtime_ns, target, lim])
        image_source_path = os.path.join(out, ".img-source")
        if not a.force and os.path.exists(os.path.join(out, ".progress-img.json")):
            if not os.path.exists(image_source_path) or open(image_source_path, "rb").read() != image_source:
                die("image shard inputs changed; use --force or a new output directory")
    has_pname = has_names(db)
    if has_pname:
        generators.append(("pname", pname_members))
        name_source = dump([meta.get("names_built_at"), os.path.abspath(a.src), os.stat(a.src).st_mtime_ns, target, lim])
        name_source_path = os.path.join(out, ".pname-source")
        if not a.force and os.path.exists(os.path.join(out, ".progress-pname.json")):
            if not os.path.exists(name_source_path) or open(name_source_path, "rb").read() != name_source:
                die("person name shard inputs changed; use --force or a new output directory")
    for sub, gen in generators:
        pk[sub] = p = Packer(out, sub, target, a.force, budget)
        if sub == "img":
            with open(image_source_path + ".part", "wb") as f:
                f.write(image_source)
            os.replace(image_source_path + ".part", image_source_path)
        if sub == "pname":
            with open(name_source_path, "wb") as f: f.write(name_source)
        other = sum(len(previous.starts) for key, previous in pk.items() if key != sub)
        p.budget = budget - other
        if len(p.starts) > p.budget:
            die(f"{sub}: existing shards exceed --max-files")
        if p.done:
            log(sub, "already done:", len(p.starts), "files"); continue
        log(sub, "packing from id", p.next)
        n = 0
        for id_, val in gen(db, p.next, lim):
            p.add(id_, val); n += 1
            if n % 500000 == 0: log(sub, n, "members,", len(p.starts), "files")
        p.finish()
        log(sub, "done:", len(p.starts), "files,", p.bytes, "bytes")
    total = sum(len(packer.starts) for packer in pk.values()) + name_files
    if total + 2 > a.max_files: die(f"{total + 2} files would exceed --max-files {a.max_files}")
    counts = {"node": pk["node"].count, "edge": 0, "name": 0, "nodeFiles": len(pk["node"].starts), "edgeFiles": len(pk["edge"].starts), "nameFiles": 0}
    if has_images:
        counts["img"] = pk["img"].count
        counts["imgFiles"] = len(pk["img"].starts)
    if has_pname:
        counts["pname"] = pk["pname"].count
        counts["pnameFiles"] = len(pk["pname"].starts)
    if a.limit_ids:
        counts["edge"] = db.execute("SELECT count(*) FROM edge WHERE src < ?", (lim,)).fetchone()[0]
    else:
        counts["edge"] = sum(json.loads(meta.get("stats", "{}")).get("edges", {}).values())
    counts["nameFiles"], counts["name"] = names_phase(db, a, out, lim, P)
    if sum(len(packer.starts) for packer in pk.values()) + counts["nameFiles"] + 2 > a.max_files:
        die("total file count exceeds --max-files")
    man = {"version": meta.get("built_at"), "format": 2, "schema": int(meta.get("schema", 1)), "namePrefix": P, "counts": counts,
           "nodeStarts": pk["node"].starts, "edgeStarts": pk["edge"].starts}
    if has_images:
        man["imgStarts"] = pk["img"].starts
        if meta.get("images_built_at"):
            man["version"] = f"{man['version']}-img-{meta['images_built_at']}"
    if has_pname:
        man["pnameStarts"] = pk["pname"].starts
        if meta.get("names_built_at"):
            man["version"] = f"{man['version']}-names-{meta['names_built_at']}"
    if a.checksums:
        files = {}
        for sub in ("node", "edge", "name") + (("img",) if has_images else ()) + (("pname",) if has_pname else ()):
            if not os.path.isdir(os.path.join(out, sub)): continue
            d = os.path.join(out, sub)
            for fn in sorted(os.listdir(d)):
                if fn.endswith(".json.gz"): files[f"{sub}/{fn}"] = hashlib.sha256(open(os.path.join(d, fn), "rb").read()).hexdigest()
        man["files"] = files
    with open(f"{out}/manifest.json", "wb") as f: f.write(dump(man))
    with open(f"{out}/_headers", "w", newline="\n") as f:
        f.write("/node/*\n  Content-Type: application/octet-stream\n  Cache-Control: public, max-age=86400\n"
                "/edge/*\n  Content-Type: application/octet-stream\n  Cache-Control: public, max-age=86400\n"
                "/name/*\n  Content-Type: application/octet-stream\n  Cache-Control: public, max-age=86400\n"
                "/manifest.json\n  Cache-Control: public, max-age=300\n")
        if has_images:
            f.write("/img/*\n  Content-Type: application/octet-stream\n  Cache-Control: public, max-age=86400\n")
        if has_pname:
            f.write("/pname/*\n  Content-Type: application/octet-stream\n  Cache-Control: public, max-age=86400\n")
    log("DONE", counts, "files", total + 2)

# ------------------------------------------------------------------ estimate (sampling)
def estimate(a, db, meta, lim):
    P, target = a.name_prefix, a.target_kb * 1024
    # strata of equal NODE COUNT (id density is very uneven: low ids are dense), found in one index pass
    ids = [r[0] for r in db.execute("SELECT id FROM node WHERE id < ? ORDER BY id", (lim,))]
    STR, STEP = 1000, 20  # 1000 strata; sample every 20th (offset 10) -> 50 strata
    bounds = [ids[i * len(ids) // STR] for i in range(STR)] + [ids[-1] + 1]
    del ids
    sampled = list(range(STEP // 2, STR, STEP))
    generators = [("node", node_members), ("edge", edge_members)]
    if image_tables(db) & {"img", "img_wp"}:
        generators.append(("img", image_members))
    if has_names(db):
        generators.append(("pname", pname_members))
    tot = {sub: [0, 0] for sub, _ in generators}  # bytes, members
    for s in sampled:
        lo, hi = bounds[s], bounds[s + 1]
        for sub, gen in generators:
            p = Packer("", sub, target, False, 10 ** 9, stat_only=True)
            for id_, val in gen(db, lo, hi): p.add(id_, val)
            p.close()
            tot[sub][0] += p.bytes; tot[sub][1] += p.count
        log("stratum", s, "node bytes so far", tot["node"][0], "edge", tot["edge"][0])
    k = STR / len(sampled)
    est = {}
    for sub, _ in generators:
        b = tot[sub][0] * k
        est[sub] = {"bytes": int(b), "members": int(tot[sub][1] * k), "files": int(b // target) + 1}
    # names: exact for every STEP-th bucket (needs a scan of the name table; sha1 only)
    nb, nrows, nsel, need = {}, 0, 0, 16 ** P
    for k_, ent in name_rows(db, lim):
        nrows += 1
        h = int(hashlib.sha1(k_.encode("utf-8")).hexdigest()[:P], 16)
        if h % STEP: continue
        nb.setdefault(h, {}).setdefault(k_, []).append(ent); nsel += 1
        if nrows % 5000000 == 0: log("name rows scanned", nrows)
    nbytes, biggest = 0, 0
    for h, grp in nb.items():
        obj = name_obj(grp)
        sz = len(gzip.compress(dump(obj), 9, mtime=0)); nbytes += sz; biggest = max(biggest, sz)
    est["name"] = {"bytes": int(nbytes * need / max(len(nb), 1)), "rows": nrows, "files": need, "sampledBuckets": len(nb), "maxSampledFile": biggest}
    files = sum(entry["files"] for entry in est.values()) + 2
    size = sum(est[x]["bytes"] for x in est)
    est["total"] = {"files": files, "bytes": size, "MiB": round(size / 1048576, 1), "withinMaxFiles": files <= a.max_files}
    log("ESTIMATE", json.dumps(est, indent=1))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src"); ap.add_argument("outdir")
    ap.add_argument("--format", type=int, choices=(1, 2), default=2)
    ap.add_argument("--limit-ids", type=int, default=0, help="testing: only ids < N")
    ap.add_argument("--shard", type=int, default=2048, help="format 1 only")
    ap.add_argument("--target-kb", type=int, default=160, help="format 2: gzipped size at which a node/edge file is closed")
    ap.add_argument("--name-prefix", type=int, default=3)
    ap.add_argument("--max-files", type=int, default=19500, help="format 2: abort if the site would exceed this many files")
    ap.add_argument("--checksums", action="store_true", help="format 2: include per-file sha256 in the manifest")
    ap.add_argument("--estimate", action="store_true", help="format 2: sample the atlas and print projected files/size; writes nothing")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    lim = a.limit_ids or (1 << 62)
    db = open_db(a.src)
    meta = dict(db.execute("SELECT k, v FROM meta").fetchall())
    probe_schema(db)
    log("schema", meta.get("schema", "1"), "node cols", len(NODE_COLS), "name.t", NAME_T[0])
    if a.estimate: return estimate(a, db, meta, lim)
    os.makedirs(a.outdir, exist_ok=True)
    (export_v1 if a.format == 1 else export_v2)(a, db, meta, a.outdir, lim)

main()
