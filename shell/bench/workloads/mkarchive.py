# Q bot Phase 0, workload 3: makes the archive that is unpacked. The same bytes wherever it runs: 400 files in 20
# folders, 8 MB of text that compresses about as source code does, fixed times and owners. Writes archive.tar.gz in
# the current folder and prints its size. The timed part is `tar xzf archive.tar.gz`, not this script.
import gzip
import io
import tarfile

WORDS = ["kernel", "holospace", "machine", "resume", "label", "proof", "theorem", "vector", "page", "worker", "store", "suspend", "grant", "agent", "terminal", "display"]


def text(seed, size):
    out = []
    state = seed * 2654435761 % 4294967296
    length = 0
    while length < size:
        state = (state * 1103515245 + 12345) % 2147483648
        word = WORDS[(state >> 16) % len(WORDS)]
        out.append(word)
        length += len(word) + 1
        if (state >> 8) % 11 == 0:
            out.append("\n")
            length += 1
    return " ".join(out).encode()[:size]


raw = io.BytesIO()
with tarfile.open(fileobj=raw, mode="w", format=tarfile.USTAR_FORMAT) as tar:
    for n in range(400):
        data = text(n + 1, 20000)
        info = tarfile.TarInfo(f"unpacked/dir{n % 20:02d}/file{n:03d}.txt")
        info.size = len(data)
        info.mtime = 1796083200
        info.mode = 0o644
        tar.addfile(info, io.BytesIO(data))
with open("archive.tar.gz", "wb") as f:
    with gzip.GzipFile(fileobj=f, mode="wb", compresslevel=6, mtime=0) as z:
        z.write(raw.getvalue())
print(len(raw.getvalue()))
