import { storeJson } from './fileModels/store.json'
import { i18n } from './i18n'
import { sdk } from './sdk'
import { relayHostId, relayInterfaceId } from './utils'

// Only onion addresses (published by the Tor service) can be chosen, so a LAN
// IP, .local name or clearnet domain never ends up inside a public listing.
export const primaryUrl = sdk.setupPrimaryUrl({
  id: 'set-primary-url',
  hostId: relayHostId,
  interfaceId: relayInterfaceId,
  metadata: {
    name: i18n('Choose Onion Address'),
    description: i18n(
      'Choose which onion address goes into every listing as the download location. Only onion addresses with SSL off are offered, so your IP address is never published. With one such address, it is chosen for you.',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: null,
    visibility: 'enabled',
  },
  field: { name: i18n('Onion address'), description: null },
  filter: { predicate: (h) => h.hostname.endsWith('.onion') && !h.ssl },
  fallback: false,
  get: storeJson.read((s) => s.primaryUrl),
  set: (effects, url) => storeJson.merge(effects, { primaryUrl: url }),
})
