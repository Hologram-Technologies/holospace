# Q bot Phase 0, workload 2 as the debian image can run it (it has perl, not python3): loop.py's loop, the same
# three million iterations of integer arithmetic. Prints the same sum, 5999999.
my $total = 0;
for (my $i = 0; $i < 3_000_000; $i++) { $total += ($i * $i) % 7; }
print "$total\n";
