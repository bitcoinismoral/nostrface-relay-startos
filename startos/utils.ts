// Constants shared across the package.

/** The public front door (gateway): relay websocket + web seeds + info page. */
export const gatewayPort = 8080
export const relayHostId = 'relay'
export const relayInterfaceId = 'relay'

/** The upstream nf-relay, bound to loopback inside the container only. */
export const internalRelayPort = 7284

/** Gitea's StartOS package: stable host id and internal port (gitea-startos/startos/utils.ts). */
export const giteaHostId = 'main'
export const giteaInternalPort = 3000

/** Tor's StartOS package: SOCKS proxy host id and port (tor-startos/startos/utils). */
export const torSocksHostId = 'socks'
export const torSocksPort = 9050

/** Public NostrFace relays your events are mirrored to (over Tor) by default. */
export const defaultMirrorRelays = [
  'wss://relay.nostrface.co',
  'wss://relay2.nostrface.co',
  'wss://relay3.nostrface.co',
]

export const dataMount = '/data'

/** Gitea's Git LFS object store: `git/lfs` on its `main` volume (GITEA__lfs__PATH=/data/git/lfs). */
export const giteaLfsSubpath = 'git/lfs'
export const giteaLfsMount = '/gitea-lfs'
