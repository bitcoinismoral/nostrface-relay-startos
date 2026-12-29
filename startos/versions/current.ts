import { VersionInfo } from '@start9labs/start-sdk'
import { storeJson } from '../fileModels/store.json'

export const current = VersionInfo.of({
  version: '0.4.0:10',
  releaseNotes: {
    en_US: `- Security: malformed request targets such as GET // no longer crash the public gateway.\n- Security: only repositories owned by the Gitea token's own account can be published. Private repositories require the new explicit Allow private repositories setting.\n- Security: public relay mirroring is off by default. During this upgrade, private publishing and public mirroring are disabled once; re-enable them only after reviewing their warnings. Previously published events are not withdrawn.\n- Added security regression tests, a package security contact, and clear independent/unofficial project notices.`,
  },
  migrations: {
    // Older releases enabled both by default. Require fresh consent once.
    up: async ({ effects }) => {
      await storeJson.merge(effects, {
        gitea: { publishPrivate: false },
        mirror: { enabled: false },
      })
    },
    down: async () => {},
  },
})
