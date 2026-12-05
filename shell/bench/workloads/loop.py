# Q bot Phase 0, workload 2: a Python loop. Three million iterations of integer arithmetic; prints the sum.
total = 0
for i in range(3_000_000):
    total += (i * i) % 7
print(total)
