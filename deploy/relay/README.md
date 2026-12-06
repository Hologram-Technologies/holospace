# Hologram's relay

`relay.gethologram.ai` is where a person's devices meet: Prism ID link offers, device sync, the id's public log and
signalling for direct paths. It replaces two third parties that were the defaults, `https://ntfy.sh` (relay) and
`stun:stun.cloudflare.com:3478` (STUN). It sees only sealed messages and the public addresses STUN reports.

## Run it

1. A Linux host Hologram controls, with a public IPv4 (and IPv6 if available). Open TCP 80 and 443, UDP and TCP 3478.
2. DNS: an `A` (and `AAAA`) record `relay.gethologram.ai` to that host, **DNS only, not proxied**, so the traffic and
   TLS terminate on Hologram's host and STUN on 3478 reaches it.
3. Copy this folder to the host and run `docker compose up -d`.
4. Check: `curl https://relay.gethologram.ai/v1/health` answers `{"healthy":true}`, and a STUN client
   (`stunclient relay.gethologram.ai 3478`) reports the caller's public address.

Only after step 4 passes should the shell's defaults (`shell/relay.mjs` `RELAY_DEFAULT` and `STUN_DEFAULT`,
`shell/frame/source/frame/frame.mjs` `PRISM_RELAY`) ship: until then device linking and recovery would have no relay.

## What changes for people

Nothing they kept: a person who chose a relay keeps it. Everyone on the default moves to this one. Messages retained on
ntfy.sh before the switch are not copied; an unanswered link offer (five minutes) is simply made again.
