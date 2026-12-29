import { FileHelper, z } from '@start9labs/start-sdk'
import { sdk } from '../sdk'
import { defaultMirrorRelays } from '../utils'

const giteaShape = z.looseObject({
  token: z.string().nullable().catch(null),
  publishReleases: z.boolean().catch(true),
  publishRepoFiles: z.boolean().catch(true),
  publishPrivate: z.boolean().catch(false),
  publishNotes: z.boolean().catch(true),
  announceListings: z.boolean().catch(true),
  topicReleases: z.string().min(1).catch('nostrface'),
  topicRepo: z.string().min(1).catch('nostrface-repo'),
  topicNotes: z.string().min(1).catch('nostrface-notes'),
  pollMinutes: z.number().int().min(1).max(1440).catch(10),
})

const relayShape = z.looseObject({
  name: z.string().min(1).catch('NostrFace Relay'),
  description: z
    .string()
    .min(1)
    .catch('Open-weight models and datasets, relayed over Tor.'),
  writePolicy: z.enum(['owner', 'open']).catch('owner'),
  extraWriters: z.array(z.string()).catch([]),
  profileName: z.string().nullable().catch(null),
  profileAbout: z.string().nullable().catch(null),
  /** lud16 Lightning address for zaps, e.g. name@getalby.com */
  lightningAddress: z.string().nullable().catch(null),
})

const mirrorShape = z.looseObject({
  enabled: z.boolean().catch(false),
  relays: z.array(z.string()).catch(() => [...defaultMirrorRelays]),
})

const shape = z.looseObject({
  /** Nostr secret key, 64 hex. Generated on install; replaceable via Import Key. */
  secretKey: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional()
    .catch(undefined),
  /** The onion URL put into every listing. Empty = not chosen yet. */
  primaryUrl: z.string().catch(''),
  gitea: giteaShape.catch(() => giteaShape.parse({})),
  relay: relayShape.catch(() => relayShape.parse({})),
  mirror: mirrorShape.catch(() => mirrorShape.parse({})),
})

export const giteaDefaults = giteaShape.parse({})
export const relayDefaults = relayShape.parse({})
export const mirrorDefaults = mirrorShape.parse({})

// Kept on the `startos` volume, which is never mounted into the app container.
export const storeJson = FileHelper.json(
  { base: sdk.volumes.startos, subpath: './store.json' },
  shape,
)

// Written by the Sync Now action, watched by the sync daemon.
export const triggerJson = FileHelper.json(
  { base: sdk.volumes.main, subpath: './state/trigger.json' },
  z.looseObject({ at: z.string().optional().catch(undefined) }),
)

// Written by the sync daemon after every cycle.
export const statusJson = FileHelper.json(
  { base: sdk.volumes.main, subpath: './state/status.json' },
  z.looseObject({
    at: z.string().optional().catch(undefined),
    ok: z.boolean().catch(true),
    messages: z.array(z.string()).catch([]),
    listings: z.number().catch(0),
    notes: z.number().catch(0),
    mirrorPending: z.number().catch(0),
    busy: z.string().optional().catch(undefined),
  }),
)

// Anonymous download totals, written by the gateway (bytes per listing per day).
export const statsJson = FileHelper.json(
  { base: sdk.volumes.main, subpath: './state/stats.json' },
  z.looseObject({
    since: z.string().catch(''),
    listings: z
      .record(
        z.string(),
        z.looseObject({
          bytes: z.number().catch(0),
          torrents: z.number().catch(0),
          days: z.record(z.string(), z.number()).catch({}),
          last: z.string().nullable().catch(null),
        }),
      )
      .catch({}),
  }),
)

// What has been published (written by the sync): listing key -> model.
export const listingsJson = FileHelper.json(
  { base: sdk.volumes.main, subpath: './state/listings.json' },
  z.record(
    z.string(),
    z.looseObject({
      modelId: z.string().catch(''),
      title: z.string().catch(''),
      size: z.number().catch(0),
    }),
  ),
)
