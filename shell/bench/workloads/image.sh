#!/bin/sh
# Q bot Phase 0: the workloads the debian image can run with what it holds (perl, tar, gzip; no compiler, no python3),
# timed where this runs. The same script runs natively and in the guest.
#   sh image.sh <folder holding loop.pl and archive.tar.gz> [runs]
# Prints one line per run: <workload> <milliseconds>.
#   perl-loop   loop.pl: loop.py's loop in perl (the Python loop's stand-in)
#   unpack      tar xzf archive.tar.gz (400 files, 8.4 MB; mkarchive.py made it)
#   gzip-9      gzip -9 of the archive's 8.4 MB tar (compiled C doing CPU work: the compile's stand-in)
src=$1
runs=${2:-3}
work=${TMPDIR:-/tmp}/qbot-image
rm -rf "$work"; mkdir -p "$work"; cp "$src/loop.pl" "$src/archive.tar.gz" "$work/"; cd "$work" || exit 1
now() { date +%s%N; }
ms() { echo $(( ($2 - $1) / 1000000 )); }
for i in $(seq 1 "$runs"); do a=$(now); perl loop.pl >/dev/null; b=$(now); echo "perl-loop $(ms "$a" "$b")"; done
perl loop.pl
for i in $(seq 1 "$runs"); do rm -rf unpacked; a=$(now); tar xzf archive.tar.gz; b=$(now); echo "unpack $(ms "$a" "$b")"; done
echo "files $(find unpacked -type f | wc -l)"
gzip -dc archive.tar.gz > archive.tar
for i in $(seq 1 "$runs"); do a=$(now); gzip -9 -c archive.tar > a9.gz; b=$(now); echo "gzip-9 $(ms "$a" "$b")"; done
echo "gzip-9 output $(wc -c < a9.gz) bytes"
perl -e 'print "perl $^V\n"'; tar --version | head -1; gzip --version | head -1
