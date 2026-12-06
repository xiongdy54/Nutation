# Robust parallel extraction: split a single-stream bz2 file at block boundaries (48-bit block magic, bit-aligned),
# decode each segment independently with CPython's libbz2 (reference decoder), then stitch the JSON lines cut at seams.
# Usage: python extract2.py <dump.json.bz2> <out_dir> [segments] [workers]
import bz2, gzip, json, os, sys, time
import multiprocessing as mp
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from extract import work  # same filter + compact record as extract.py

MAGIC = 0x314159265359
READ = 32 * 1024 * 1024
t0 = time.time()
def log(*a):
    print(f"[{time.time()-t0:7.0f}s]", *a, flush=True)

def bits_at(buf, bitpos, n=48):
    byte = bitpos // 8
    v = int.from_bytes(buf[byte:byte + 8], "big")
    shift = 64 - (bitpos % 8) - n
    return (v >> shift) & ((1 << n) - 1)

def patterns():
    out = []
    for s in range(8):
        v = MAGIC << (64 - 48 - s)
        b = v.to_bytes(8, "big")
        lo = 0 if s == 0 else 1
        hi = (s + 48) // 8
        out.append((s, lo, b[lo:hi]))
    return out
PATS = patterns()

def first_block_after(f, pos):
    f.seek(pos)
    buf = f.read(16 * 1024 * 1024)
    best = None
    for s, lo, pat in PATS:
        i = buf.find(pat)
        while i >= 0:
            bitpos = (i - lo) * 8 + s
            if bitpos >= 0 and bits_at(buf, bitpos) == MAGIC:
                if best is None or bitpos < best: best = bitpos
                break
            i = buf.find(pat, i + 1)
    if best is None: raise RuntimeError(f"no block magic near {pos}")
    return pos * 8 + best

def shifted_reader(f, start_bit, end_bit):
    """yield bytes of the bitstream [start_bit, end_bit) re-aligned to byte boundaries"""
    s = start_bit % 8
    pos = start_bit // 8
    end_byte = (end_bit + 7) // 8 + 1
    f.seek(pos)
    carry = None
    while pos < end_byte:
        chunk = f.read(min(READ, end_byte - pos))
        if not chunk: break
        pos += len(chunk)
        if s == 0:
            yield chunk
            continue
        arr = np.frombuffer(chunk if carry is None else carry + chunk, dtype=np.uint8)
        out = ((arr[:-1].astype(np.uint16) << s) | (arr[1:] >> (8 - s))).astype(np.uint8)
        carry = chunk[-1:]
        yield out.tobytes()

def seg_job(args):
    path, outd, k, sb, eb, last = args
    dec = bz2.BZ2Decompressor()
    head = None
    tail = b""
    items_n = classes_n = 0
    fi = gzip.open(os.path.join(outd, f"items.s{k:04d}.jsonl.gz"), "wb", compresslevel=3)
    fc = gzip.open(os.path.join(outd, f"classes.s{k:04d}.jsonl.gz"), "wb", compresslevel=3)
    batch = []
    def flush():
        nonlocal items_n, classes_n, batch
        if not batch: return
        it, cl = work(batch)
        for r in it: fi.write(r + b"\n")
        for r in cl: fc.write(r + b"\n")
        items_n += len(it); classes_n += len(cl); batch = []
    err = None
    with open(path, "rb") as f:
        first = True
        try:
            for piece in shifted_reader(f, sb, eb):
                data = dec.decompress((b"BZh9" + piece) if first else piece)
                first = False
                if not data: continue
                data = tail + data
                lines = data.split(b"\n")
                tail = lines.pop()
                if head is None:
                    head = lines.pop(0) if k > 0 else b""
                for line in lines:
                    if (b'"enwiki"' in line or b'"zhwiki"' in line or b'"jawiki"' in line or b'"P279"' in line):
                        batch.append(line)
                        if len(batch) >= 2000: flush()
                if dec.eof: break
        except (OSError, EOFError) as e:
            err = str(e)  # expected at the very end of the last segment (whole-stream CRC)
    if head is None: head = b""
    flush()
    fi.close(); fc.close()
    return k, items_n, classes_n, head, tail, err

def main():
    path, outd = sys.argv[1], sys.argv[2]
    K = int(sys.argv[3]) if len(sys.argv) > 3 else 128
    W = int(sys.argv[4]) if len(sys.argv) > 4 else 12
    os.makedirs(outd, exist_ok=True)
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        assert f.read(4) == b"BZh9"
        starts = [32]
        for k in range(1, K):
            starts.append(first_block_after(f, k * size // K))
    starts = sorted(set(starts))
    ends = starts[1:] + [size * 8]
    log("segments", len(starts))
    jobs = [(path, outd, k, sb, eb, k == len(starts) - 1) for k, (sb, eb) in enumerate(zip(starts, ends))]
    seams = {}
    tot_i = tot_c = 0
    with mp.Pool(W) as pool:
        for k, ni, nc, head, tail, err in pool.imap_unordered(seg_job, jobs):
            seams[k] = (head, tail)
            tot_i += ni; tot_c += nc
            log(f"seg {k} items={ni} classes={nc}" + (f" err={err}" if err else ""), f"total items={tot_i}")
    # stitch: tail(k) + head(k+1) is one complete line
    stitched = []
    for k in range(len(starts) - 1):
        line = seams[k][1] + seams[k + 1][0]
        if line.strip(): stitched.append(line)
    it, cl = work(stitched)
    with gzip.open(os.path.join(outd, "items.seams.jsonl.gz"), "wb") as fi:
        for r in it: fi.write(r + b"\n")
    with gzip.open(os.path.join(outd, "classes.seams.jsonl.gz"), "wb") as fc:
        for r in cl: fc.write(r + b"\n")
    log(f"DONE items={tot_i + len(it)} classes={tot_c + len(cl)} seams={len(stitched)}")

if __name__ == "__main__":
    main()
