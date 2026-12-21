import { sdk } from './sdk'

// `staging` only ever holds files while they are being hashed.
export const { createBackup, restoreInit } = sdk.setupBackups(async () =>
  sdk.Backups.ofVolumes('main', 'startos').setOptions({
    exclude: ['/staging/'],
  }),
)
