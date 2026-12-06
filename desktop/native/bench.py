#!/usr/bin/env python3
"""Boots the pinned Debian 13 on KVM (q35), logs in on its serial console, and times the workload the in-tab
emulator ran (a perl prime sieve, gzip of /usr/bin/perl, find over /usr/share): 127.7 s cold, 59.3 s hot there."""
import os, socket, subprocess, time, re

sock_path = "/root/kvm-serial.sock"
if os.path.exists(sock_path):
    os.unlink(sock_path)
t0 = time.time()
qemu = subprocess.Popen([
    "qemu-system-x86_64", "-accel", "kvm", "-machine", "q35", "-cpu", "host", "-smp", "4", "-m", "2048",
    "-nodefaults", "-no-user-config", "-nographic", "-display", "none",
    "-kernel", "/srv/holo/vmlinuz", "-initrd", "/srv/holo/initrd.img",
    "-append", "root=/dev/vda rw console=ttyS0 random.trust_cpu=on quiet",
    "-drive", "file=/root/hdebian/disk.img,format=raw,if=none,id=d0,snapshot=on", "-device", "virtio-blk-pci,drive=d0",
    "-serial", f"unix:{sock_path},server=on,wait=off",
], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for _ in range(100):
    if os.path.exists(sock_path):
        break
    time.sleep(0.05)
s = socket.socket(socket.AF_UNIX)
s.connect(sock_path)
s.settimeout(0.2)
buf = b""

def read_until(pattern, limit):
    global buf
    end = time.time() + limit
    while time.time() < end:
        try:
            chunk = s.recv(65536)
            if chunk:
                buf += chunk
        except socket.timeout:
            pass
        m = re.search(pattern, buf)
        if m:
            return True
    return False

read_until(rb"login: ", 60)
print(f"login prompt: {time.time() - t0:.2f} s")
s.sendall(b"root\n")
read_until(rb"# ", 20)
print(f"shell: {time.time() - t0:.2f} s")
cmd = ("TIMEFORMAT=%R; for i in 1 2; do time (perl -e 'my @p; N: for my $n (2..30000) { for my $q (@p) { last if $q*$q > $n; next N if $n % $q == 0 } push @p, $n }'; "
       "gzip -c /usr/bin/perl >/dev/null; find /usr/share -xdev | wc -l >/dev/null); done; echo BENCH-DONE; nproc; "
       "TIMEFORMAT=%R; time (head -c 16777216 /dev/zero | sha256sum >/dev/null); time (dd if=/dev/zero of=/root/w bs=1M count=256 conv=fsync status=none; rm -f /root/w); echo ALL-$((40+2))-DONE\n")
mark = len(buf)
for i in range(0, len(cmd), 32):
    s.sendall(cmd[i:i + 32].encode())
    time.sleep(0.03)
read_until(rb"ALL-42-DONE\r?\n", 300)
out = buf[mark:].decode("latin1")
print(out[-500:])
qemu.kill()
