import { primaryUrl } from '../primaryUrl'
import { sdk } from '../sdk'
import { connectGitea } from './connectGitea'
import { downloadStats } from './downloadStats'
import { exportKey, importKey, showIdentity } from './identity'
import { relaySettings } from './relaySettings'
import { syncNow } from './syncNow'

export const actions = sdk.Actions.of()
  .addAction(showIdentity)
  .addAction(downloadStats)
  .addAction(connectGitea)
  .addAction(primaryUrl.action)
  .addAction(relaySettings)
  .addAction(syncNow)
  .addAction(exportKey)
  .addAction(importKey)
