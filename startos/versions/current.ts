import { VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '0.4.0:8',
  releaseNotes: {
    en_US: `- Download instructions (info page, announcements, Relay Address and Key) now use ALL_PROXY=socks5h://127.0.0.1:9050, which works with both the Rust and Node nf CLI over Tor.`,
  },
  migrations: {
    up: async () => {},
    down: async () => {},
  },
})
