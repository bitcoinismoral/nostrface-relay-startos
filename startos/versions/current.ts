import { VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '0.4.0:9',
  releaseNotes: {
    en_US: `- Gitea sync reports individual release and repository errors and continues with the remaining items. Only successfully published listings are saved to the gateway state.\n- Public relay mirroring errors now make the Gitea Sync health check fail with the reason shown.\n- Coordinator dependencies are locked for reproducible builds, pnpm is pinned, and 14 unit tests run during every image build.`,
  },
  migrations: {
    up: async () => {},
    down: async () => {},
  },
})
