import { utils } from '@start9labs/start-sdk'
import { storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import { connectGitea } from '../actions/connectGitea'

// Create the relay's Nostr key whenever one is missing (install, or a store
// that lost it), and ask the user to connect Gitea until they have.
export const seedFiles = sdk.setupOnInit(async (effects, kind) => {
  const store = await storeJson.read().once()
  const patch: { secretKey?: string } = {}
  if (!store?.secretKey) {
    patch.secretKey = utils.getDefaultString({ charset: 'a-f,0-9', len: 64 })
  }
  await storeJson.merge(effects, patch)

  if (!store?.gitea?.token) {
    await sdk.action.createOwnTask(effects, connectGitea, 'important', {
      reason: i18n(
        'Connect Gitea so the relay can publish your models, datasets and notes',
      ),
    })
  }
})
