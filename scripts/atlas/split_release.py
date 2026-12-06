# Split a big file (atlas.sqlite, 2.4 GB) into GitHub-Releases-sized parts + a manifest for electron/atlasDownload.js (D315).
# Usage: python split_release.py <file> <outdir> [--part-mb 1900] [--name atlas.sqlite]
# Writes <outdir>/<name>.001 .002 ... and <outdir>/atlas-full.json:
#   {"name":..., "size":N, "sha256":"<whole>", "parts":[{"url":"atlas.sqlite.001","size":N,"sha256":"..."}]}
# part urls are relative names; the client resolves them against the manifest's own URL, so upload the parts and
# atlas-full.json to the same release (set atlasFullUrl to the release's atlas-full.json download URL).
import argparse, hashlib, json, os, sys

ap = argparse.ArgumentParser()
ap.add_argument("file"); ap.add_argument("outdir")
ap.add_argument("--part-mb", type=int, default=1900, help="GitHub Releases limit is 2 GiB per asset")
ap.add_argument("--name", default="", help="base name of the parts (default: the input file name)")
a = ap.parse_args()
name = a.name or os.path.basename(a.file)
os.makedirs(a.outdir, exist_ok=True)
psize = a.part_mb * 1024 * 1024
whole = hashlib.sha256()
parts, idx = [], 0
with open(a.file, "rb") as src:
    while True:
        idx += 1
        fn = f"{name}.{idx:03d}"
        h, n = hashlib.sha256(), 0
        tmp = os.path.join(a.outdir, fn + ".tmp")
        with open(tmp, "wb") as out:
            while n < psize:
                buf = src.read(min(8 * 1024 * 1024, psize - n))
                if not buf: break
                out.write(buf); h.update(buf); whole.update(buf); n += len(buf)
        if n == 0:
            os.remove(tmp); break
        os.replace(tmp, os.path.join(a.outdir, fn))
        parts.append({"url": fn, "size": n, "sha256": h.hexdigest()})
        print(fn, n, flush=True)
        if n < psize: break
man = {"name": name, "size": sum(p["size"] for p in parts), "sha256": whole.hexdigest(), "parts": parts}
with open(os.path.join(a.outdir, "atlas-full.json"), "w", newline="\n") as f:
    json.dump(man, f, indent=1)
print("atlas-full.json", len(parts), "parts", man["size"], "bytes sha256", man["sha256"])
