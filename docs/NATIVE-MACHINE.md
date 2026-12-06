# The native machine: Holo Linux on the computer's own hypervisor

The same machine as the tab's, run by the Hologram desktop app in real QEMU on the operating system's hypervisor (KVM on
Linux and in WSL2, Hypervisor.framework on macOS, the Windows Hypervisor Platform on Windows). The page asks for a
machine as it always has; where the desktop app is there, the machine runs natively, and where it is not, it runs in
the tab's emulator. One face, two engines.

## Measured (2026-12-06, AMD Ryzen AI Max 390, 24 threads, Windows 11; QEMU 10.2.1 with KVM inside WSL2)

The machine is the pinned Debian 13 of `shell/machine/base.json`, built again here by `machine/debian/root.sh`: its
`vmlinuz`, `initrd.img` and `disk.img` have the pinned SHA-256s, byte for byte, and nothing in them was changed.

| | In the tab (emulator, Chromium) | Native (QEMU, KVM, q35, 4 CPUs) | Faster by |
|---|---|---|---|
| Power on to a shell | 39 s (first wake) | 4.35 s | 9x |
| A perl sieve, gzip of perl, find over /usr/share: first run | 127.7 s | 0.588 s | 217x |
| The same, run again | 59.3 s | 0.205 s | 289x |
| SHA-256 of 16 MB | about 55 s | 0.026 s | about 2,000x |
| Write 256 MB to the disk with fsync | over 300 s for 2 GB | 0.535 s | |

The native numbers were taken under nested virtualisation (KVM inside WSL2's own Hyper-V machine), so bare-metal KVM
and Hypervisor.framework should do no worse. The script is `desktop/native/bench.py`.

## What did not work, and why

- **QEMU's `microvm` machine** loses the end of the initrd it loads, on KVM, on WHPX and in TCG alike: Debian's
  initrd then lacks `/usr/sbin/modprobe` (its last entries), cannot load ext4 and stops in the initramfs. The standard
  `q35` machine loads the same files whole. Native runs use `q35`.
- **WHPX in the QEMU installed here** (11.0.50, a development snapshot) is erratic: `q35` ends with "Unexpected VP
  exit code 4" and `microvm` hangs in its firmware. A released QEMU must be measured before WHPX is offered; until
  then, a Windows computer with WSL2 runs the machine on KVM there.
- **mvm** (tinylabscom/mvm, Apache-2.0) runs microVMs on Firecracker and Apple's hypervisor, on Linux and on macOS 26+
  Apple Silicon only. It is not the engine (no Windows), but what it does is taken: a guest agent rather than SSH,
  egress denied by default through the host with names allowed one by one, a root verified at boot, warm standbys.

## The design

1. **One face.** The desktop app's preload gives Hologram's page one bridge, `hologramMachine`, as it gives
   `hologramBrowser`; `startMachine` uses it where it is there and the emulator otherwise. The machine's API
   (wake, sleep, run, type, console, files) is the same for both, so Q, its agents, the Computer tab and the IDE do
   not know which engine runs.
2. **κ throughout.** The kernel, the initrd and the disk are published as objects named by their BLAKE3 labels, as
   the tab's pieces are, and fetched from the same places; the disk is a copy-on-write overlay over the published
   one, so a person's machine costs only what they changed.
3. **Fast wake.** At sleep QEMU writes its state (migration to a file) beside the overlay, both kept by label; at wake
   it is restored, not booted.
4. **A guest agent.** Commands go as the tab's do (`/workspace/.hs-tasks`), over virtio-9p where the host has it
   (Linux, macOS, WSL2) and over a virtio-serial channel where it has not (QEMU on Windows).
5. **Secure by construction.** Hardware isolation; the bridge answers only Hologram's own page (the window navigates
   only within Hologram's origin); the guest's network is QEMU's user network with `restrict=on`, and its way out is
   the app's proxy, which refuses the person's own network as the tab's does.
6. **Proved.** A LexLean word decides which engine runs a machine (native where the app is and the person allowed it,
   the emulator otherwise) and what the page may ask of the bridge; a test holds the app's code to it, as
   `ui/app/src/BrowserViews.lex.tex` holds `desktop/browser-views.cjs`.
