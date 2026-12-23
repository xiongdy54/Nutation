# Atlas online shard format (D315)

Produced by `scripts/atlas/export_shards.py`; consumed by `electron/atlasOnline.js`.
Static files only (Cloudflare Pages / CDN); no server logic. Two formats; `manifest.format` selects (absent = 1).
**Format 2 is the default** (size-packed, ~7.2k files for the full atlas, well under Pages' 20,000-file / 25 MiB limits).
Format 1 (`--format 1`, fixed id ranges, `shard=2048`) is kept for compatibility.

## Encoding (both formats)

- Every file is a single JSON document, UTF-8 (no ASCII escaping), compact separators `,` `:`, then **gzip -9 with mtime=0**
  (bytes are deterministic). The client stores the gzip bytes verbatim and `zlib.gunzipSync` on read.
  Do not rely on `Content-Encoding` (Pages must serve `.json.gz` as `application/octet-stream`, see `_headers`).
- `null` = SQL NULL. Numbers are JSON numbers (rank/conf are floats). `id` = integer Wikidata Q number (no "Q").

## Format 2 layout

```
manifest.json
_headers
node/<i>.json.gz     i = 0..len(nodeStarts)-1
edge/<i>.json.gz     i = 0..len(edgeStarts)-1
name/<sha1(norm)[:P]>.json.gz     P = namePrefix lowercase hex chars -> 16^P files (4096 for P=3)
img/<i>.json.gz      optional (D369), i = 0..len(imgStarts)-1
pname/<i>.json.gz    optional (D424), i = 0..len(pnameStarts)-1
```

### node/<i> and edge/<i> (size-packed)

Consecutive ids (ascending) are packed into one file until its gzipped size reaches `--target-kb` (default 160); then the next file starts.
File `i` covers ids in `[starts[i], starts[i+1])` (last file: `[starts[last], +inf)`), where `starts` is `nodeStarts` / `edgeStarts`
in the manifest (sorted ascending; `starts[i]` = the first id actually stored in file `i`). **Client: binary search for the
largest `i` with `starts[i] <= id`**; `id < starts[0]` = no file. A missing id inside a file = absent (clients treat as empty).
Node and edge files are numbered independently (their `starts` differ). The final file may be well under the target, and a file
can overshoot the target by up to the compressor's buffer (observed 160 KB target → ~165–220 KB files).

- `node/<i>`: object keyed by id as decimal string → node row with the columns of `export_shards.py` `NODE_COLS`
  (`id, kind, field, topic, parent, rank, zh, zht, en, ja, mt, gloss_zh, gloss_en, y0, y1, redirect, def_zh, def_en`). Includes redirect rows.
  `def_zh` / `def_en` (genus-differentia definitions, D318) exist only when exported from a schema-2 atlas; clients treat a missing key as `null`.
  Resolve redirects as the local DB does (`redirect` → look up that id, possibly in another file).
  `field` / `topic` / `parent` may be negative pseudo-field ids (those live in the core DB `field` table, not in shards).
- `edge/<i>`: only ids that have any edge: `{"<id>": {"o": [[dst,type,pred,conf,source],…], "i": [[src,type,pred,conf,source],…]}}`
  (`o`: edge.src = id; `i`: edge.dst = id; sorted by (type, other end)). Each edge appears twice overall (src side `o`, dst side `i`).
  `type` ∈ `b p c a e u r`.

### name/<h>

`h = sha1(utf8(norm)).hexdigest()[:P]`. `{"<norm>": [[node, w, t], …]}` sorted by `w` desc (ties node asc), ≤ 10 entries per norm.
`t` = `name.t` (schema 2, D318): `"L"` label; alias type `syn` / `trans` / `narrow` / `broad` / `rel` / `split`; `null` = unclassified alias.
Shards exported from a schema-1 atlas have `[node, w]` only; clients read `h[2]` when present and otherwise treat it as `null`
(old clients read only the first two items, so the format stays compatible). `noise` aliases have no name entry.
`norm(s)` = `NFKC → lowercase → remove /[\s　·・\-_'"()（）[\]【】《》〈〉,，.。:：;；!！?？/]+/g` (identical to `norm()` in
`electron/atlas.js` / `build_atlas.py`). Exact lookup only. The request path contains only the hash prefix.

### img/<i>

Optional image metadata uses the same size-packed lookup as `node/`, with its
own ascending `manifest.imgStarts` array. Each decimal node ID maps to an array
of at most four distinct files in D369 §6.1 priority order, with Wikipedia first
images following Wikidata images (`zh`, `en`, `ja` in that order).

```json
{"9312":[{"p":"P18","f":"Immanuel Kant.jpg","a":"Johann Gottlieb Becker"},{"p":"page_image_free","f":"Kant portrait.jpg","s":"wp","l":"en"}]}
```

`p` is the Wikidata property or `page_image_free`, `f` is the Commons filename,
and optional `a` is the author. Wikipedia records carry `s: "wp"` and language
`l`. The four-file cap applies across both sources. External IDs and captions
are retained in SQLite. `counts.img` counts node IDs and `counts.imgFiles` counts
shard files. Both counts and `imgStarts` are omitted for Atlases without image
tables. Format 1 omits image shards.

### pname/<i>

Optional native names of people, size-packed with its own `manifest.pnameStarts`.

```json
{"7186":{"n":[["Marie Curie","fr","native"],["Maria Skłodowska","pl","birth"]],"l":"pl:m,fr:u"}}
```

`n`: `[text, lang, role(, kana)]`, main name first, role `native` / `birth` / `other`. `l`: the person's languages, `m` mother
tongue, `u` used, `c` country. `a`: TTS accent id (omitted when unknown). `n` is absent when no native form is certain.
`counts.pname`, `counts.pnameFiles` and `pnameStarts` are omitted for Atlases without the `person_name` table.

### manifest.json (format 2)

```json
{"version":"<meta.built_at>", "format":2, "schema":2, "namePrefix":3,
 "counts":{"node":N,"edge":N,"name":N,"nodeFiles":N,"edgeFiles":N,"nameFiles":N},
 "nodeStarts":[1,2471,…], "edgeStarts":[1,18,…]}
```

- `version` = source `meta.built_at`, with `-img-<meta.images_built_at>` appended for merged image Atlases and `-names-<meta.names_built_at>` for Atlases with person names. A changed version invalidates the client cache.
- `schema` = source `meta.schema` (`1` = no `t` in name entries / no `def_*` in nodes; `2` = D318 sense data).
- No per-file sha256 map by default (`--checksums` adds `"files": {"node/0.json.gz": "<sha256>", …}`).
- `counts.edge` for `--limit-ids` runs counts edges with `src < N` only.
- `imgStarts`, `counts.img`, and `counts.imgFiles` are optional. When present, `--checksums` includes the corresponding `img/` files.

### _headers (Cloudflare Pages)

```
/node/*   Content-Type: application/octet-stream, Cache-Control: public, max-age=86400   (same for /edge/*, /name/*)
/img/*    Content-Type: application/octet-stream, Cache-Control: public, max-age=86400   (when present)
/manifest.json   Cache-Control: public, max-age=300
```

Directory splats are used instead of `/*.json.gz`; they are unambiguous in Pages' `_headers` syntax and cover exactly the data files.

### Guards, resumability, memory

- Aborts (exit 2) if the planned site would exceed `--max-files` (default 19500, counting name files + manifest + `_headers`), or any file > 24 MiB.
- Streaming: node/edge members are read in id order and fed to an incremental gzip compressor (constant memory); edges are a merge of the
  `edge_src` and `edge_dst` index scans. Names go through temp bucket files as before.
- Resumable: each finished node/edge file is written as `*.part` then renamed, and `.progress-node.json` / `.progress-edge.json`
  record `starts` + next id; rerun continues from there (`--force` restarts). Name files are skipped if present (without `--force`).
- `--estimate`: writes nothing; samples 50 of 1000 equal-node-count id strata (+ every 20th name bucket) and prints projected files/size.

## Format 1 (legacy)

```
node/<id // shard>.json.gz    edge/<id // shard>.json.gz    name/<sha1(norm)[:P]>.json.gz
manifest: {"version","schema":1,"shard":2048,"namePrefix":3,"counts":{…},"files":{"node/12.json.gz":"<sha256>",…}}
```

Only ranges containing at least one node exist (404 = empty). Contents of node/edge/name files are as in format 2. The client reads
`shard` / `namePrefix` from the manifest; it does not hard-code them.

## Full-download manifest (not a shard file)

`scripts/atlas/split_release.py` writes `atlas.sqlite.001…` and `atlas-full.json`
(`{name,size,sha256,parts:[{url,size,sha256}]}`, part urls relative to the manifest URL) for `electron/atlasDownload.js` (`atlasFullUrl` ending in `.json`).
