#!/usr/bin/env python3
"""Zero-token, deterministic Atlas extraction (image metadata, D369; raw person names, D424) and merge tools."""
import argparse
import bz2
from contextlib import closing, nullcontext
import html
import json
import multiprocessing as mp
import os
from pathlib import Path
import re
import signal
import sqlite3
import tempfile
import time
import urllib.parse
import urllib.request
import zlib

try:
    from orjson import loads
except ImportError:
    loads = json.loads

IMAGE_PROPS = (
    "P18 P41 P94 P109 P117 P154 P158 P181 P207 P242 P367 P491 P692 P996 P1442 P1543 P1621 P1846 "
    "P1943 P1944 P2713 P2716 P2910 P3311 P3383 P3451 P4291 P5555 P5775 P8224 P8592 P15 P3030 "
    "P7417 P6802 P948 P4004 P8517"
).split()
EXT_PROPS = "P225 P662 P3634 P4610 P3151 P846".split()
Q_RE = re.compile(r"^Q(\d+)$", re.I)
# D424: raw person-name statements. Kept verbatim in the side database so cleaning rules can change without a rescan.
NAME_PROPS = "P1559 P1477 P742 P1787 P1814 P898 P103 P1412 P27".split()
# Labels kept per person: languages the app can speak, plus historical ones used by P1559.
LABEL_LANGS = frozenset((
    "mul en fr de es pt it nl ru uk be pl cs sk sl hr sr sr-ec sr-el bs mk bg ro hu tr az kk uz sv da nb nn no fi et lv lt is ga cy eu ca gl "
    "el grc la he yi ar arz fa ckb ku hi bn ur ta te ml mr gu pa kn or si ne th vi id ms jv tl km lo my mn bo ka hy sq eo "
    "ja ko zh zh-hans zh-hant zh-cn zh-tw zh-hk yue lzh sw am af"
).split())
SCAN_FORMAT = 2
ID_RE = re.compile(rb'\{\s*(?:"type":\s*"item",\s*)?"id":\s*"Q(\d+)"')
PROP_BYTES = re.compile(rb'"(?:' + b"|".join(p.encode() for p in IMAGE_PROPS + EXT_PROPS) + rb')"')
TABLES = ("img", "img_ext", "img_wp", "img_author")
LANGS = ("zh", "en", "ja")
CHUNK = 4 * 1024 * 1024

def dbopen(path, ro=False):
    return sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True) if ro else sqlite3.connect(path, uri=True)

def schema(db, transaction=False):
    start = "BEGIN IMMEDIATE;" if transaction else ""
    db.executescript(start + """
    CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS img(node INTEGER, prop TEXT, ord INTEGER, file TEXT, caption TEXT, PRIMARY KEY(node,prop,ord)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS img_ext(node INTEGER, prop TEXT, val TEXT, PRIMARY KEY(node,prop)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS img_wp(node INTEGER, lang TEXT, file TEXT, PRIMARY KEY(node,lang)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS img_author(file TEXT PRIMARY KEY, author TEXT, fetched INTEGER) WITHOUT ROWID;
    """)

def require_distinct(*paths):
    resolved = [Path(path).resolve() for path in paths]
    for index, path in enumerate(resolved):
        for other in resolved[:index]:
            if path == other or (path.exists() and other.exists() and path.samefile(other)):
                raise ValueError("input and output paths must be distinct")

def qid(value):
    if isinstance(value, int): return value
    m = Q_RE.fullmatch(str(value or ""))
    return int(m.group(1)) if m else None

def caption_of(claim):
    captions = {}
    for entry in (claim.get("qualifiers") or {}).get("P2096", []):
        value = (entry.get("datavalue") or {}).get("value") or {}
        if not isinstance(value, dict):
            continue
        lang, text = value.get("language", "").split("-")[0], value.get("text")
        if text and lang in LANGS:
            captions.setdefault(lang, text)
    return next((captions[lang] for lang in LANGS if lang in captions), None)

def bitmap(atlas):
    high, count = atlas.execute("SELECT max(id), count(*) FROM node WHERE id > 0").fetchone()
    bits = bytearray((high or 0) // 8 + 1)
    for (node,) in atlas.execute("SELECT id FROM node WHERE id > 0"):
        bits[node // 8] |= 1 << (node % 8)
    return bits, count

def bitmap_of(atlas, where):
    bits = bytearray((atlas.execute("SELECT max(id) FROM node").fetchone()[0] or 0) // 8 + 1)
    for (node,) in atlas.execute(f"SELECT id FROM node WHERE id > 0 AND {where}"):
        bits[node // 8] |= 1 << (node % 8)
    return bits

def person_record(node, entity):
    """zlib(JSON {labels: {text: [lang]}, <prop>: [[value, rank, kana?]]}); None when nothing is usable."""
    claims, out = entity.get("claims") or {}, {}
    for prop in NAME_PROPS:
        rows = []
        for claim in claims.get(prop) or ():
            rank = claim.get("rank")
            value = ((claim.get("mainsnak") or {}).get("datavalue") or {}).get("value")
            if rank == "deprecated" or value is None:
                continue
            if isinstance(value, dict):
                value = [value["language"], value["text"]] if "text" in value else value.get("id")
            if not value:
                continue
            row = [value, 1 if rank == "preferred" else 0]
            kana = next((q["datavalue"]["value"] for q in (claim.get("qualifiers") or {}).get("P1814", ()) if "datavalue" in q), None)
            rows.append(row + [kana] if kana else row)
        if rows:
            out[prop] = rows
    labels = {}
    for lang, item in (entity.get("labels") or {}).items():
        if lang in LABEL_LANGS and item.get("value"):
            labels.setdefault(item["value"], []).append(lang)
    if labels:
        out["labels"] = labels
    if not out:
        return None
    return node, zlib.compress(json.dumps(out, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 6)

def contains(bits, node):
    return node is not None and node > 0 and node // 8 < len(bits) and bits[node // 8] & (1 << (node % 8))

def records(line, bits, persons=b""):
    """-> (image rows, external-id rows, person row or None)"""
    # Entity lines start with their id: skip unrelated entities before parsing the JSON.
    match = ID_RE.match(line)
    if match and not contains(bits, int(match.group(1))):
        return (), (), None
    is_person = bool(match) and contains(persons, int(match.group(1)))
    if not is_person and match and not PROP_BYTES.search(line):
        return (), (), None
    text = line.strip().removesuffix(b",")
    if not match and not text.startswith(b"{"):
        return (), (), None
    entity = loads(text)
    node = qid(entity.get("id"))
    if not contains(bits, node):
        return (), (), None
    person = person_record(node, entity) if contains(persons, node) else None
    claims = entity.get("claims") or {}
    images, ids = [], []
    for prop in IMAGE_PROPS + EXT_PROPS:
        statements = claims.get(prop) or ()
        preferred = sorted(statements, key=lambda claim: claim.get("rank") != "preferred")
        ordinal = 0
        for claim in preferred:
            snak = claim.get("mainsnak") or {}
            if claim.get("rank") == "deprecated":
                continue
            datatype = "commonsMedia" if prop in IMAGE_PROPS else "string" if prop == "P225" else "external-id"
            value = (snak.get("datavalue") or {}).get("value")
            if snak.get("datatype") != datatype or not isinstance(value, str) or not value.strip():
                continue
            if prop in EXT_PROPS:
                ids.append((node, prop, value.strip()))
                break
            images.append((node, prop, ordinal, value.strip(), caption_of(claim)))
            ordinal += 1
    return images, ids, person

def identify(path):
    stat = os.stat(path)
    return [str(Path(path).resolve()), stat.st_size, stat.st_mtime_ns]

def get_meta(db, key):
    row = db.execute("SELECT v FROM meta WHERE k=?", (key,)).fetchone()
    return row[0] if row else None

def mark(db, key, value="1"):
    db.execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (key, value))

def boundaries(path, segments):
    if segments == 1:
        return [0, os.path.getsize(path) * 8]
    from extract2 import bits_at, first_block_after
    size = os.path.getsize(path)
    with open(path, "rb") as src:
        if not re.fullmatch(rb"BZh[1-9]", src.read(4)):
            raise ValueError("invalid bzip2 header")
        src.seek(max(size - 16, 0))
        offset = src.tell() * 8
        tail = src.read() + b"\0" * 8
        # Single-stream bzip2 ends with a 48-bit magic + CRC + at most 7 padding bits.
        end = next((pos for pos in range(size * 8 - 87, size * 8 - 79)
                    if pos >= offset and bits_at(tail, pos - offset) == 0x177245385090), size * 8)
        starts = {32}
        for i in range(1, segments):
            try:
                block = first_block_after(src, i * size // segments)
            except RuntimeError:
                # A seek near EOF may come after the final data block.
                if size - i * size // segments > 16 * 1024 * 1024:
                    raise
                continue
            if block < end:
                starts.add(block)
    return sorted(starts) + [end]

def chunks(path, start, end):
    if end is None:
        with bz2.open(path, "rb") as src:
            while data := src.read(CHUNK):
                yield data
        return
    from extract2 import shifted_reader
    with open(path, "rb") as src:
        header = src.read(4)
        dec = bz2.BZ2Decompressor()
        pending = (end - start + 7) // 8
        for piece in shifted_reader(src, start, end):
            data = dec.decompress(header + piece, CHUNK)
            header = b""
            while data or not dec.needs_input:
                if data:
                    yield data
                if dec.needs_input:
                    break
                data = dec.decompress(b"", CHUNK)
            if dec.eof:
                break

def worker_init(bits, persons):
    global worker_bits, worker_persons
    worker_bits, worker_persons = bits, persons
    signal.signal(signal.SIGINT, signal.SIG_IGN)

def segment(job):
    path, index, start, end, spool_dir = job
    spool = os.path.join(spool_dir, f"{index}.jsonl")
    head, tail = None, b""
    with open(spool, "w", encoding="utf-8") as out:
        for data in chunks(path, start, end):
            lines = (tail + data).split(b"\n")
            tail = lines.pop()
            if head is None and lines:
                head = lines.pop(0) if index > 0 else b""
            for line in lines:
                images, ids, person = records(line, worker_bits, worker_persons)
                if images or ids or person:
                    row = [images, ids, [person[0], person[1].hex()] if person else None]
                    out.write(json.dumps(row, ensure_ascii=False) + "\n")
    return index, spool, head, tail

def save_records(db, images, ids, person=None):
    db.executemany("INSERT OR REPLACE INTO img VALUES (?,?,?,?,?)", images)
    db.executemany("INSERT OR REPLACE INTO img_ext VALUES (?,?,?)", ids)
    if person:
        node, data = person
        db.execute("INSERT OR REPLACE INTO person_raw VALUES (?,?)", (node, bytes.fromhex(data) if isinstance(data, str) else data))

def scan(a):
    require_distinct(a.atlas, a.dump, a.out)
    fingerprint = json.dumps([identify(a.dump), identify(a.atlas), a.segments, SCAN_FORMAT])
    with closing(dbopen(a.out)) as db:
        schema(db)
        previous = get_meta(db, "scan:input")
        if a.resume and previous and previous != fingerprint:
            raise ValueError("scan inputs changed; use a fresh side database or restart without --resume")
        if a.resume and previous and get_meta(db, "scan:done"):
            print("scan already complete", flush=True)
            return
        if previous and previous != fingerprint:
            raise ValueError("scan inputs changed; use a fresh side database")
        starts = boundaries(a.dump, a.segments)
        total = len(starts) - 1
        with closing(dbopen(a.atlas, True)) as atlas:
            bits, nodes = bitmap(atlas)
            persons = bitmap_of(atlas, "kind = 'person'")
        with db:
            db.execute("CREATE TABLE IF NOT EXISTS person_raw(node INTEGER PRIMARY KEY, data BLOB)")
            db.execute("CREATE TABLE IF NOT EXISTS scan_seam(seg INTEGER PRIMARY KEY, head BLOB, tail BLOB)")
            if not a.resume or not previous:
                for table in ("img", "img_ext", "person_raw", "scan_seam"):
                    db.execute(f"DELETE FROM {table}")
                db.execute("DELETE FROM meta WHERE k LIKE 'seg:%:done' OR k LIKE 'scan:seg:%' OR k='scan:done'")
            mark(db, "scan:input", fingerprint)
            mark(db, "scan:segments", str(total))
            mark(db, "atlas:nodes", str(nodes))
            mark(db, "images_dump", f"{Path(a.dump).name} ({os.path.getsize(a.dump)} bytes)")
        done = {row[0] for row in db.execute("SELECT seg FROM scan_seam")}
        todo = [i for i in range(total) if i not in done]
        if a.limit_segments:
            todo = todo[:a.limit_segments]
        with tempfile.TemporaryDirectory(prefix="atlas-images-", dir=Path(a.out).resolve().parent) as temp:
            jobs = [(a.dump, i, starts[i], None if total == 1 else starts[i + 1], temp) for i in todo]
            pool = mp.Pool(min(a.workers, len(jobs)), worker_init, (bits, persons)) if a.workers > 1 and jobs else nullcontext(False)
            if len(jobs) == 1:
                worker_init(bits, persons)
            with pool as workers:
                results = workers.imap_unordered(segment, jobs) if workers else map(segment, jobs)
                for index, spool, head, tail in results:
                    with db, open(spool, encoding="utf-8") as rows:
                        for line in rows:
                            save_records(db, *json.loads(line))
                        db.execute("INSERT INTO scan_seam VALUES (?,?,?)", (index, head, tail))
                        mark(db, f"seg:{index}:done")
                        mark(db, f"scan:seg:{index}")
                    os.unlink(spool)
                    done.add(index)
                    print(f"scan segments {len(done)}/{total}", flush=True)
        if len(done) == total:
            # Join raw seam fragments in order; an unusually long entity can
            # span entire segments with no newline (head is NULL in SQLite).
            remainder = b""
            with db:
                for head, tail in db.execute("SELECT head, tail FROM scan_seam ORDER BY seg"):
                    if head is None:
                        remainder += tail
                    else:
                        save_records(db, *records(remainder + head, bits, persons))
                        remainder = tail
                save_records(db, *records(remainder, bits, persons))
                mark(db, "scan:done")

def page_rows(path):
    from enrich_wp import sql_rows
    return sql_rows(path, "pp_page", "pp_propname", "pp_value")

def pages(a):
    require_distinct(a.atlas, a.out)
    with closing(dbopen(a.atlas, True)) as atlas:
        ids, _ = bitmap(atlas)
    with closing(dbopen(a.out)) as db:
        schema(db)
        for lang, path in zip(a.lang, a.page_props):
            if lang not in LANGS: raise ValueError(f"unsupported language: {lang}")
            require_distinct(path, a.out)
            fingerprint = json.dumps([identify(path), identify(a.atlas)])
            key = f"pages:{lang}:input"
            if get_meta(db, key) == fingerprint and get_meta(db, f"pages:{lang}"):
                continue
            with db:
                db.execute("CREATE TEMP TABLE page_q(page INTEGER PRIMARY KEY, node INTEGER)")
                db.execute("CREATE TEMP TABLE page_image(page INTEGER PRIMARY KEY, file TEXT)")
                for page, prop, value in page_rows(path):
                    if prop == "wikibase_item":
                        q = qid(value)
                        if contains(ids, q): db.execute("INSERT INTO page_q VALUES (?,?)", (page, q))
                    elif prop == "page_image_free" and value:
                        db.execute("INSERT INTO page_image VALUES (?,?)", (page, value))
                db.execute("DELETE FROM img_wp WHERE lang=?", (lang,))
                db.execute("INSERT INTO img_wp SELECT node, ?, min(file) FROM page_q JOIN page_image USING(page) GROUP BY node", (lang,))
                db.execute("DROP TABLE page_q")
                db.execute("DROP TABLE page_image")
                mark(db, key, fingerprint)
                mark(db, f"pages:{lang}")
            print(f"pages {lang}: {db.execute('SELECT count(*) FROM img_wp WHERE lang=?', (lang,)).fetchone()[0]}", flush=True)

def clean_author(raw):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]*>", "", raw))).strip()[:60] or None

def normalized_file(title):
    key = title.removeprefix("File:").replace("_", " ").strip()
    return key[:1].upper() + key[1:]

def fetch_authors(files):
    params = {"action": "query", "format": "json", "formatversion": 2, "prop": "imageinfo",
              "iiprop": "extmetadata", "redirects": 1, "titles": "|".join("File:" + f for f in files)}
    url = "https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "Nutation/D369 Atlas image metadata builder"})
    with urllib.request.urlopen(req, timeout=15) as response:
        data = json.load(response)
    if "error" in data:
        raise ValueError(f"Commons API: {data['error']}")
    query = data["query"]
    authors_by_title = {}
    redirects = {normalized_file(row["from"]): normalized_file(row["to"]) for row in query.get("redirects", [])}
    for page in query["pages"]:
        info = next(iter(page.get("imageinfo", [])), {})
        raw = info.get("extmetadata", {}).get("Artist", {}).get("value", "")
        authors_by_title[normalized_file(page["title"])] = clean_author(raw)
    results = []
    for file in files:
        key = normalized_file(file)
        results.append(authors_by_title.get(redirects.get(key, key)))
    return results

def authors(a):
    with closing(dbopen(a.out)) as db:
        schema(db)
        pending = """
            SELECT file FROM (SELECT file FROM img UNION SELECT file FROM img_wp)
            WHERE file IS NOT NULL AND instr(file, '|') = 0 AND file NOT IN (SELECT file FROM img_author)
            ORDER BY file LIMIT ?
        """
        if a.dry_run:
            count = db.execute(f"SELECT count(*) FROM ({pending})", (a.limit,)).fetchone()[0]
            print(json.dumps({"authors_pending": count}))
            return
        cursor = db.execute(pending, (a.limit,))
        written = 0
        while rows := cursor.fetchmany(a.batch):
            if written:
                time.sleep(a.sleep)
            batch = [row[0] for row in rows]
            values = fetch_authors(batch)
            fetched = int(time.time() * 1000)
            with db:
                db.executemany("INSERT OR IGNORE INTO img_author VALUES (?,?,?)", ((file, author, fetched) for file, author in zip(batch, values)))
                mark(db, "authors:cursor", batch[-1])
            written += len(batch)
            print(f"authors {written}", flush=True)

def merge(a):
    target = a.atlas if a.in_place else a.out or str(Path(a.atlas).with_name("atlas-next.sqlite"))
    require_distinct(a.atlas, a.images, *(() if a.in_place else (target,)))
    if a.in_place:
        merge_into(target, a.images)
    else:
        with tempfile.TemporaryDirectory(prefix="atlas-merge-", dir=Path(target).resolve().parent) as temp:
            tmp = os.path.join(temp, "atlas.sqlite")
            with closing(dbopen(a.atlas, True)) as src, closing(dbopen(tmp)) as dst:
                src.backup(dst)
            merge_into(tmp, a.images)
            os.replace(tmp, target)
    print(target)

def merge_into(target, image_db):
    with closing(dbopen(target)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='node'").fetchone():
            raise ValueError("merge target must be an Atlas database")
        db.execute("ATTACH DATABASE ? AS src", (Path(image_db).resolve().as_uri() + "?mode=ro",))
        pending = db.execute("SELECT 1 FROM src.meta WHERE k='scan:input' AND NOT EXISTS (SELECT 1 FROM src.meta WHERE k='scan:done')").fetchone()
        if pending:
            raise ValueError("finish the Wikidata scan before merging")
        schema(db, transaction=True)
        with db:
            # A side DB that was only scanned has no img_wp rows; a table it does not hold keeps the Atlas's own rows.
            filled = [t for t in TABLES if db.execute(f"SELECT 1 FROM src.{t} LIMIT 1").fetchone()]
            for table in filled:
                db.execute(f"DELETE FROM main.{table}")
            for table in ("img", "img_ext", "img_wp"):
                if table in filled: db.execute(f"INSERT INTO main.{table} SELECT * FROM src.{table} WHERE node IN (SELECT id FROM main.node)")
            if "img_author" in filled: db.execute("INSERT INTO main.img_author SELECT * FROM src.img_author WHERE file IN (SELECT file FROM main.img UNION SELECT file FROM main.img_wp)")
            mark(db, "images")
            mark(db, "images_built_at", str(int(time.time() * 1000)))
            dump = db.execute("SELECT v FROM src.meta WHERE k='images_dump'").fetchone()
            mark(db, "images_dump", dump[0] if dump else "")

def stats(path, top):
    with closing(dbopen(path, True)) as db:
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        result = {t: db.execute(f"SELECT count(*) FROM {t}").fetchone()[0] if t in tables else 0 for t in TABLES}
        result["nodes"] = db.execute("SELECT count(DISTINCT node) FROM img").fetchone()[0] if "img" in tables else 0
        if "node" in tables:
            result["atlas_nodes"] = db.execute("SELECT count(*) FROM node").fetchone()[0]
        elif "meta" in tables:
            result["atlas_nodes"] = int(get_meta(db, "atlas:nodes") or 0)
        if "img_wp" in tables:
            result["wiki_nodes"] = db.execute("SELECT count(DISTINCT node) FROM img_wp").fetchone()[0]
        if "img_author" in tables:
            result["author_coverage"] = db.execute("SELECT count(*) FROM img_author WHERE author IS NOT NULL").fetchone()[0]
        if "person_raw" in tables:
            result["person_raw"] = db.execute("SELECT count(*) FROM person_raw").fetchone()[0]
        result["segments_done"] = sum(1 for (k,) in db.execute("SELECT k FROM meta WHERE k LIKE 'seg:%:done'")) if "meta" in tables else 0
        result["segments_total"] = int(get_meta(db, "scan:segments") or 0) if "meta" in tables else 0
        if "img" in tables and top:
            result["top_properties"] = db.execute("SELECT prop, count(*) n FROM img GROUP BY prop ORDER BY n DESC, prop LIMIT ?", (top,)).fetchall()
        print(json.dumps(result, ensure_ascii=False, sort_keys=True))

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("scan")
    s.add_argument("dump")
    s.add_argument("atlas")
    s.add_argument("out")
    s.add_argument("--segments", type=int, default=128)
    s.add_argument("--workers", type=int, default=min(16, os.cpu_count() or 1))
    s.add_argument("--resume", action="store_true")
    s.add_argument("--limit-segments", type=int)
    p = sub.add_parser("pages")
    p.add_argument("atlas")
    p.add_argument("out")
    p.add_argument("--lang", action="append", choices=LANGS, required=True)
    p.add_argument("--page-props", action="append", required=True)
    u = sub.add_parser("authors")
    u.add_argument("out")
    u.add_argument("--limit", type=int, default=-1)
    u.add_argument("--batch", type=int, default=50)
    u.add_argument("--sleep", type=float, default=.5)
    u.add_argument("--dry-run", action="store_true")
    m = sub.add_parser("merge")
    m.add_argument("atlas")
    m.add_argument("images")
    g = m.add_mutually_exclusive_group()
    g.add_argument("--in-place", action="store_true")
    g.add_argument("--out")
    t = sub.add_parser("stats")
    t.add_argument("out")
    t.add_argument("--top", type=int, default=20)
    a = ap.parse_args()
    if a.cmd == "scan":
        if a.segments < 1 or a.workers < 1 or (a.limit_segments is not None and a.limit_segments < 1):
            ap.error("segment and worker counts must be positive")
        scan(a)
    elif a.cmd == "pages":
        if len(a.lang) != len(a.page_props): ap.error("each --lang requires --page-props")
        pages(a)
    elif a.cmd == "authors":
        if not 1 <= a.batch <= 50 or a.sleep < 0 or a.limit < -1:
            ap.error("authors requires 1–50 titles per batch, nonnegative sleep and a limit of -1 or more")
        authors(a)
    elif a.cmd == "merge": merge(a)
    else:
        if a.top < 0: ap.error("--top must be nonnegative")
        stats(a.out, a.top)

if __name__ == "__main__": main()
