# Parallel ranged downloader for the Wikidata JSON dump (resumable).
# Usage: python dl.py <out_file>
import json, os, sys, threading, time, urllib.request

SIZE = 103919291959
SOURCES = [("https://dumps.wikimedia.your.org/wikidatawiki/entities/latest-all.json.bz2", 14),
           ("https://dumps.wikimedia.org/wikidatawiki/entities/latest-all.json.bz2", 0)]
CHUNK = 64 * 1024 * 1024
out = sys.argv[1]
state_path = out + ".done.json"
done = set(json.load(open(state_path))) if os.path.exists(state_path) else set()
n_chunks = (SIZE + CHUNK - 1) // CHUNK
todo = [i for i in range(n_chunks) if i not in done]
lock = threading.Lock()
if not os.path.exists(out):
    with open(out, "wb") as f:
        f.truncate(SIZE)
got = 0
t0 = time.time()

def worker(url):
    global got
    fh = open(out, "r+b")
    while True:
        with lock:
            if not todo:
                return
            i = todo.pop(0)
        a = i * CHUNK
        b = min(SIZE, a + CHUNK) - 1
        for attempt in range(12):
            try:
                req = urllib.request.Request(url, headers={"Range": f"bytes={a}-{b}", "User-Agent": "nutation-atlas-builder/0.1"})
                with urllib.request.urlopen(req, timeout=60) as r:
                    if r.status != 206:
                        raise IOError(f"status {r.status}")
                    data = r.read()
                if len(data) != b - a + 1:
                    raise IOError("short read")
                fh.seek(a)
                fh.write(data)
                fh.flush()
                with lock:
                    done.add(i)
                    got += len(data)
                    if len(done) % 20 == 0:
                        json.dump(sorted(done), open(state_path, "w"))
                        el = time.time() - t0
                        print(f"{len(done)}/{n_chunks} chunks, {got/el/1e6:.1f} MB/s", flush=True)
                break
            except Exception as e:
                time.sleep(min(60, 2 ** attempt))
        else:
            with lock:
                todo.append(i)

threads = [threading.Thread(target=worker, args=(u,)) for u, n in SOURCES for _ in range(n)]
for t in threads: t.start()
for t in threads: t.join()
json.dump(sorted(done), open(state_path, "w"))
print("COMPLETE" if len(done) == n_chunks else f"INCOMPLETE {len(done)}/{n_chunks}", flush=True)
