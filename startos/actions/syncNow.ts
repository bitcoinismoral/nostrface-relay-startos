import { triggerJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'

export const syncNow = sdk.Action.withoutInput(
  'sync-now',
  async () => ({
    name: i18n('Sync Now'),
    description: i18n(
      'Check Gitea for new releases, commits and notes right away, and retry the public relays.',
    ),
    warning: null,
    allowedStatuses: 'only-running',
    group: null,
    visibility: 'enabled',
  }),
  async ({ effects }) => {
    await triggerJson.write(effects, { at: new Date().toISOString() })
    return {
      version: '1',
      title: i18n('Sync started'),
      message: i18n(
        'The relay is checking Gitea now. Large files take a while to hash; see Gitea Sync on the service page.',
      ),
      result: null,
    }
  },
)
