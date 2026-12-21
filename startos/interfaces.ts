import { i18n } from './i18n'
import { sdk } from './sdk'
import { gatewayPort, relayHostId, relayInterfaceId } from './utils'

export const setInterfaces = sdk.setupInterfaces(async ({ effects }) => {
  const multi = sdk.MultiHost.of(effects, relayHostId)
  // `ws` binding: Nostr clients connect with WebSockets; the same port also
  // answers plain HTTP for the info page and the file downloads.
  const origin = await multi.bindPort(gatewayPort, { protocol: 'ws' })
  const relay = sdk.createInterface(effects, {
    name: i18n('Relay'),
    id: relayInterfaceId,
    description: i18n(
      'Nostr clients and the nf CLI connect here, and it serves an info page and your listed files. Add an onion address with SSL turned off to share it privately.',
    ),
    type: 'ui',
    masked: false,
    schemeOverride: null,
    username: null,
    path: '',
    query: {},
  })
  return [await origin.export([relay])]
})
