#!/bin/sh
# Q bot Phase 0: the three workloads, timed where this runs. Used natively (WSL, Git Bash) and typed into the guest.
#   sh run.sh <folder holding w.c, loop.py, mkarchive.py> [runs]
# Works in a folder of its own under ${TMPDIR:-/tmp}. Prints one line per run: <workload> <milliseconds>.
# Only what each workload needs is asked for: a missing tool is said and that workload skipped.
src=$1
runs=${2:-5}
py=$(command -v python3 || command -v python)
work=${TMPDIR:-/tmp}/qbot-phase0
rm -rf "$work"; mkdir -p "$work"; cp "$src/w.c" "$src/loop.py" "$src/mkarchive.py" "$work/"; cd "$work" || exit 1
now() { date +%s%N; }
ms() { echo $(( ($2 - $1) / 1000000 )); }
if command -v gcc >/dev/null; then
  for i in $(seq 1 "$runs"); do a=$(now); gcc -O2 -o w w.c; b=$(now); echo "compile $(ms "$a" "$b")"; done
  a=$(now); ./w >/dev/null; b=$(now); echo "run-compiled $(ms "$a" "$b")"; ./w
else echo "compile absent: no gcc"; fi
if [ -n "$py" ]; then
  for i in $(seq 1 "$runs"); do a=$(now); "$py" loop.py >/dev/null; b=$(now); echo "python $(ms "$a" "$b")"; done
  "$py" mkarchive.py >/dev/null
  for i in $(seq 1 "$runs"); do rm -rf unpacked; a=$(now); tar xzf archive.tar.gz; b=$(now); echo "unpack $(ms "$a" "$b")"; done
  echo "archive $(wc -c < archive.tar.gz) bytes, $(find unpacked -type f | wc -l) files"
else echo "python absent: no python3"; echo "unpack absent: the archive is made by python"; fi
gcc --version 2>/dev/null | head -1; [ -n "$py" ] && "$py" --version; tar --version | head -1
