# G0 direct sync: WebRTC between browsers with no server, on one machine

**Date:** 2026-11-28. **Scope:** whether browsers can sync the garden's encrypted files directly, with no installed program, no signalling server and no relay, as the owner chose on 28 November (D56), and whether a member's device can carry files it cannot open (D57). **Code:** `packages/extension` on branch `research/grove-webrtc-direct-sync`: the page `entrypoints/sync/`, the setup code `src/sync/setup-code.ts`, a stand-in sealed file `src/sync/sealed.ts`, and the rig item `g0/webrtc-rig.mjs` (`bun run --cwd packages/extension g0 -- --only webrtc`). The runs used the working tree on develop at `180d42c1c` before it was committed. After the last run, only comments, the export of one type and the path the rig uses to call `route` changed; the probe was not run again. Raw sheets stayed in the gitignored `g0/out/`: `observations-webrtc-2026-11-28T23-39-40-845Z.json`, `observations-webrtc-2026-11-28T23-41-04-108Z.json` and `observations-webrtc-2026-11-28T23-43-09-347Z.json`, the last copied to `webrtc.json`.

**What it proves and what it does not.** Every browser ran on one Mac and shared its network interfaces, so the runs prove the protocol, the page and the browser's behavior, not a Wi-Fi between two laptops. A manual run on two laptops over a hotspot with no internet, a phone, and iPhone Safari are still to do (O23). The member list and the file format are stand-ins: a fixed roster of certificate fingerprints, and a single-recipient sealed file that is not the plan's format (C0, C1).

## Results at a glance

All nine cases passed in the last run, with the VPN off. Four headless Brave processes, each with its own profile, played members A, B and C and an outsider D; two more played a plain web page.

| Case | What happened | Result |
|---|---|---|
| Direct | A and B connected with no ICE servers; the pair was host to host over UDP. A sent B a 1 MiB and a 32 MiB sealed file; B stored both, opened both, and the plaintext hashes matched. The channel opened 2 to 23 ms after the second code was applied | **Pass** |
| Repeat sync | A and B connected again and compared what they hold: nothing moved either way | **Pass** |
| Interrupted | B left after 8 MiB of a 48 MiB file. B kept nothing of it; the next connection sent it whole, and it opened | **Pass** |
| Pinned fingerprint | The setup code left the certificate fingerprint out and each side supplied the one it already knew: the channel opened | **Pass** |
| Wrong pin | B expected C's certificate while A presented its own: both sides reported the connection failed, and nothing opened | **Pass** |
| Carried | A sealed a 2 MiB file to C and synced with B. B stored it and could not open it. B then synced with C, who opened it with the right hash; C also now carries B's other three files and can open none of them | **Pass** |
| Outsider | D, not in the roster, connected to A. A refused at the open and D received nothing | **Pass** |
| Reload | B's page reloaded: the same certificate and fingerprint came back from storage, with all four files | **Pass** |
| Web page | A page the browser was told to treat as a public address, like the Green Goods app on the internet, connected to another over WebRTC with the local network permission still at "prompt". A plain request from it to a local address was blocked | **Pass** |

Across all sync pages, zero requests left the extension.

## Findings

1. **No server is needed on one network.** With no ICE servers, browsers offer only host candidates, and two of them connect directly. The two codes are the only thing that has to cross between the devices.
2. **A setup code fits a small QR code.** The rig carried each code from one page to the other in place of a camera. A full description is about 640 characters; the code carries only the ICE credentials, the host candidates and, unless pinned, the fingerprint, as base32 in QR's alphanumeric mode.

   | Page | Candidates offered | With fingerprint | Fingerprint pinned |
   |---|---|---|---|
   | Extension page | 2 IPv4 and 1 IPv6 address | 98 bytes, 161 characters, QR version 7 | 66 bytes, 110 characters, version 5 |
   | Web page | 1 mDNS name | 84 bytes, 139 characters, version 6 | 52 bytes, 88 characters, version 4 |

   Pinning each device's certificate fingerprint in the member list makes the code smaller and means a device connects only to the member it expects (R22).
3. **The certificate is a stable device identity.** A WebRTC certificate stored in the page's IndexedDB survived a reload, and DTLS refused a peer whose certificate did not match the expected fingerprint. That is what lets a member list authenticate a direct connection without trusting the path the codes travelled.
4. **Chrome's local network permission did not gate WebRTC.** From a page treated as public, the permission stayed at "prompt" and a plain request to a local address failed, while the WebRTC channel opened. That holds for Brave Beta 159 headless with the address space overridden by a flag. Earlier Chrome posts said WebRTC might be covered later, so the app should be ready to ask for the permission from a button press.
5. **A web page gets less than an extension page.** The extension's page offered every interface's address in the clear. The web page offered one candidate, an mDNS name for the default-route interface only. So the app depends on mDNS resolving on the garden's Wi-Fi, which some hotspots block (O23).
6. **A VPN can stop it.** With ProtonVPN connected, its tunnel held the default route and dropped traffic to its own address. The web page offered only that interface, and the connection never got past "connecting". Turning the VPN off fixed it. A gardener with a VPN that captures every interface needs it off, or set to allow local traffic.
7. **Throughput on one machine was 16 to 66 MB/s.** It says nothing about Wi-Fi, which will be slower.

## The runs

| Run (UTC) | VPN | Result | Why |
|---|---|---|---|
| 23:39 | On | 4 of 9 passed | A defect in the probe: a sync round ended when the sender had sent, not when the receiver had stored, so the rig closed the connection before the files were kept. Fixed: the receiver now confirms with a "stored" message |
| 23:41 | On | 8 of 9 | The web page could not connect: see finding 6 |
| 23:43 | Off | 9 of 9 | The owner switched the VPN off for the run |

## Environment

| Field | Value |
|---|---|
| Device | Apple M4, macOS 27.3, the machine the earlier G0 reports used |
| Browser | Brave Browser Beta 159.1.101.57 (user agent `HeadlessChrome/159.0.0.0`), headless, fresh scratch profiles under `packages/extension/g0/out/profiles/`. No real profile was opened |
| Network | Wi-Fi `en0` as the default route in the last run. The VPN's tunnel was the default route in the first two. Addresses are not recorded |
| Web page case | Served from `127.0.0.1` with `--ip-address-space-overrides=127.0.0.1:<port>=public`; the local target was a second server on the Wi-Fi address |
| Dependencies | None added. WebRTC, Web Crypto and IndexedDB are built into the browser |

## What it informs

- D56: browser-only direct sync over WebRTC on one Wi-Fi, set up by QR codes, with no server.
- D57: members' devices carry files they cannot open.
- R22: pin each device's WebRTC certificate fingerprint in the member list.
- O23 and O24: the cases still to prove on real devices, and how long carried files are kept.
- C10 and E19 are rewritten to match. The 2026-10-24 and 2026-11-20 reports are unchanged.
