import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const v_0_4_0_0 = VersionInfo.of({
  version: '0.4.0:0',
  releaseNotes: {
    en_US:
      'First release: Tor-only NostrFace relay with Gitea publishing and mirroring.',
  },
  migrations: {
    up: async () => {},
    down: IMPOSSIBLE,
  },
})
