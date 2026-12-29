<p align="center"><img src="icon.svg" alt="NostrFace Relay" width="21%"></p>

# NostrFace Relay on StartOS

A Tor-only [NostrFace](https://nostrface.co/cli) relay and Gitea publisher, packaged for StartOS 0.4.

**Independent and unofficial:** this package is maintained by a NostrFace user, not by the NostrFace project. It is not an official NostrFace release, and use of the upstream name and logo does not imply affiliation or endorsement.

NostrFace announces open-weight AI models and datasets as signed Nostr events (NIP-35, kind 2003) and moves the bytes by BitTorrent or HTTP web seeds. This package runs the upstream NostrFace relay (`nf-relay`) behind a small **coordinator** that:

- exposes the relay on one port, readable by anyone, writable only by the owner's key (optional open mode);
- turns Gitea release attachments, tagged repositories and issues into kind-2003 listings and kind-1 notes;
- serves the listed files as web seeds by streaming them from Gitea, so files are never stored twice;
- optionally mirrors what it publishes to public NostrFace relays through Tor SOCKS only, after the user enables mirroring.

- **Upstream:** <https://github.com/nostrface/nostrface> (pinned in `Dockerfile`, `NOSTRFACE_COMMIT`)
- **Wrapper:** https://github.com/bitcoinismoral/nostrface-relay-startos
- **Icon:** the NostrFace logo, from upstream (MIT; notice in `NOTICE`)

---

## Layout

```
Dockerfile               builds upstream core + relay, then the coordinator
coordinator/src/
  main.js                `coordinator gateway` | `coordinator sync`
  gateway.js             public HTTP/WebSocket front door, write policy, NIP-11, web seeds
  sync.js                Gitea -> Nostr publisher (hash, sign, publish, mirror)
  gitea.js               minimal Gitea API client
  publisher.js           local relay + Tor-only mirror outbox
  env.js / state.js      settings from env; atomic JSON state files
coordinator/test/        Node unit tests for privacy, sync, state and LFS behavior
startos/                 StartOS 0.4 package (start-sdk 5.0.1)
```

## Image and runtime

| Property | Value |
| --- | --- |
| Image | built from `Dockerfile` (`node:22-bookworm-slim`), no native addons |
| Architectures | x86_64, aarch64 |

| Daemon | Command | Listens on | Notes |
| --- | --- | --- | --- |
| `relay` | `nf-relay --port=7284 --host=127.0.0.1 --data=/data/relay/events.json` | 127.0.0.1:7284 | upstream relay; loopback only |
| `gateway` | `coordinator gateway` | 0.0.0.0:8080 | the only exported port |
| `sync` | `coordinator sync` | none | polls Gitea every `POLL_MINUTES` |

A oneshot `dirs` creates `/data/{relay,state,staging,torrents}`.

## Volumes

| Volume | Mount | Contents |
| --- | --- | --- |
| `main` | `/data` | `relay/events.json` (all stored events), `state/*.json` (sync state, listings, mirror outbox, status, trigger), `torrents/*.torrent`, `staging/` (transient, excluded from backup) |
| `startos` | not mounted | `store.json`: Nostr secret key, Gitea token, settings, chosen onion URL |

Both are backed up (`staging/` excluded).

## Dependencies

| Package | Kind | Used for |
| --- | --- | --- |
| `gitea` | running (`primary`) | API + file source, reached via `sdk.host.getBridgeAddress` (host `main`, port 3000) |
| `tor` | running (`tor`) | onion address for the `relay` interface; SOCKS proxy (host `socks`, port 9050, `fallbackPort`) for mirroring |

## Interface

| Id | Host | Type | Port | Protocol |
| --- | --- | --- | --- | --- |
| `relay` | `relay` | ui | 8080 | `ws` |

Gateway routes: WebSocket upgrade → relay proxy; `GET /` with `Accept: application/nostr+json` → NIP-11; `GET /` → info page; `GET /files/<key>/<path>` (flat web seed); `GET /bep19/<key>/<name>/<path>` (BEP-19 web seed); `GET /torrent/<key>.torrent`; `GET /stats.json`, `/snapshot.json`, `/model/<hash>.json` (proxied from nf-relay); `GET /healthz`.

`<key>` is the first 16 hex characters of `sha256(stateKey)`, so the URL is known before hashing and can go into the torrent's `url-list`. The gateway serves only `listings.json[key].files[path]`, each mapped to a fixed Gitea path, so the rest of Gitea is never reachable.

## Publishing model

| Gitea source | Trigger | Event(s) |
| --- | --- | --- |
| Release with assets, repo topic `nostrface` | new release, or changed asset set | kind 2003 (`revision` = tag commit) + optional kind 1 announcement |
| Repo topic `nostrface-repo` | default-branch commit changes | kind 2003 of all non-dot files (LFS resolved via `/api/v1/repos/{o}/{r}/media`) |
| Issue by the token's user, repo topic `nostrface-notes` | new issue | kind 1 (labels → `t` tags, `created_at` = issue time) |
| Relay Settings | profile or onion change | kind 0, kind 10002 (`r` = onion relay) |

Only repositories owned by the Gitea token's own account are eligible; repositories owned by other users or organizations are ignored even if the token can read them. Public repositories are eligible when they carry the selected topic. Private repositories are ignored unless the user explicitly enables **Allow private repositories** in **Connect Gitea**; the topic and the private-repository setting are both required.

Listings are BEP-52 hybrid torrents built by `@nostrface/core` with **no trackers** (`trackers: []`), a flat web seed and a BEP-19 web seed on the chosen onion origin. Nothing is ever seeded. Files are downloaded to `staging/<key>` only for hashing, then deleted. A free-space check runs when sizes are known (release assets).

Listings are withheld until a non-SSL onion URL is known. `primaryUrl` is restricted to `predicate: hostname ends with .onion && !ssl` with `fallback: false`, so no LAN, mDNS, clearnet or SSL-onion address can be written into an event. When nothing is stored, `main` stores the first non-SSL onion of the `relay` interface (`startos/onion.ts`). The interface is type `ui` so the Tor service defaults new onions to SSL off (it defaults SSL on for `api` interfaces). The `gateway` health check fails with an explanation while only SSL onions exist.

A failed release or repository is recorded in the Gitea Sync health check without preventing later items from publishing. Only successfully published listings are committed to `listings.json`; failed items remain unpublished and are retried on a later cycle.

## Mirroring

Public mirroring is off by default. The upgrade migration for this release also disables it once for existing installations so the user must re-enable it deliberately. Enabling it publishes signed events and their onion download addresses to the configured public relays; disabling it does not withdraw events already sent.

When mirroring is enabled, every published event is queued in `state/outbox.json` (`done` per relay). Each cycle sends pending events to each configured relay over `socks5h://<tor bridge>:9050`, in batches of 50. A permanent refusal (`blocked`/`invalid`/`restricted`/`pow`) is not retried. With no SOCKS address the outbox just waits: there is no direct fallback. When the mirror relay list changes, the whole history of the relay's key is re-queued from the local relay. Mirror processing exceptions mark Gitea Sync unhealthy and include the error in its message.

## Actions

| Id | Name | Input | Notes |
| --- | --- | --- | --- |
| `show-identity` | Relay Address and Key | — | ws onion URL, npub (QR) |
| `connect-gitea` | Connect Gitea | token, toggles, topics, poll minutes | raises an `important` task until a token is set |
| `set-primary-url` | Choose Onion Address | non-SSL onions only | auto-filled with the first one; `important` task while none exists |
| `relay-settings` | Relay Settings | name, description, profile, write policy, extra writers, mirror on/off + list | |
| `sync-now` | Sync Now | — | writes `state/trigger.json`; only while running |
| `export-key` | Reveal Secret Key | — | Advanced |
| `import-key` | Use My Own Key | nsec or hex | Advanced |

## Health checks

| Id | Display | Meaning |
| --- | --- | --- |
| `gateway` | Relay | port 8080 listening and a non-SSL onion known; message shows the ws:// onion URL |
| `gitea-sync` | Gitea Sync | reads `state/status.json`; failure when Gitea is missing, not connected, or the last cycle errored |

## Building

Requires `start-cli`, Docker with buildx (and QEMU for the other architecture), Node 22, and network access to GitHub and the npm and Docker registries. The image build pins pnpm 10.34.10, installs coordinator dependencies from `coordinator/package-lock.json` with `npm ci`, and runs the coordinator's unit and integration tests before producing an image.

```sh
git clone https://github.com/bitcoinismoral/nostrface-relay-startos
cd nostrface-relay-startos
npm ci
make            # both architectures -> nostrface-relay_<arch>.s9pk
make x86        # or one architecture
```

Sideload the `.s9pk` in StartOS from **Sideload** in the main menu. `start-cli` 2.8+ only packs inside a packaging workspace: run `start-cli s9pk init-workspace <dir>` and clone this repository into that directory.

## Local development (no StartOS)

```sh
git clone https://github.com/nostrface/nostrface upstream && cd upstream
corepack pnpm@10.34.10 install --filter @nostrface/core --filter @nostrface/relay && corepack pnpm@10.34.10 --filter @nostrface/core --filter @nostrface/relay build && cd ..
cd coordinator && npm ci && npm test && cd ..
node upstream/server/relay/dist/index.js --port=7284 --host=127.0.0.1 --data=./events.json &
NF_SECRET_KEY=<64 hex> NF_PUBLIC_URL=http://<x>.onion GITEA_URL=http://127.0.0.1:3000 GITEA_TOKEN=<token> \
  DATA_DIR=./data node coordinator/src/main.js gateway &
... same env ... node coordinator/src/main.js sync
```

## Quick reference for AI consumers

```yaml
package_id: nostrface-relay
image: dockerBuild (Dockerfile)
architectures: [x86_64, aarch64]
volumes: { main: /data, startos: unmounted (store.json) }
dependencies: { gitea: running, tor: running }
interfaces: { relay: { type: ui, port: 8080, protocol: ws } }
daemons: [relay (127.0.0.1:7284), gateway (:8080), sync]
actions: [show-identity, connect-gitea, set-primary-url, relay-settings, sync-now, export-key, import-key]
tasks: [connect-gitea (important), set-primary-url (important)]
health_checks: [gateway, gitea-sync]
event_kinds_published: [0, 1, 2003, 10002]
```
