import { getPublicKey, nip19 } from 'nostr-tools'
import { storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { ownOnions } from '../onion'
import { primaryUrl } from '../primaryUrl'
import { sdk } from '../sdk'

const { InputSpec, Value } = sdk

const hexToBytes = (hex: string) =>
  Uint8Array.from(hex.match(/../g)!.map((b) => parseInt(b, 16)))

export const showIdentity = sdk.Action.withoutInput(
  'show-identity',
  async () => ({
    name: i18n('Relay Address and Key'),
    description: i18n(
      'Show the relay address to share and the public key your listings are signed with.',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: null,
    visibility: 'enabled',
  }),
  async ({ effects }) => {
    const key = await storeJson.read((s) => s.secretKey).once()
    if (!key)
      throw new Error(
        i18n('No Nostr key yet. Start the service once to create it.'),
      )
    const npub = nip19.npubEncode(getPublicKey(hexToBytes(key)))
    const url =
      (await primaryUrl.bestUsable(effects).once()) ??
      (await ownOnions(effects).once()).plain[0] ??
      null
    const relay = url ? url.replace(/^http/, 'ws').replace(/\/$/, '') : null
    return {
      version: '1',
      title: i18n('Relay Address and Key'),
      message: relay
        ? i18n('Share the relay address. It only works over Tor.')
        : i18n(
            'No usable onion address yet. In Interfaces → Relay, add an onion address with SSL turned off.',
          ),
      result: {
        type: 'group',
        value: [
          {
            type: 'single',
            name: i18n('Relay address'),
            description: null,
            value: relay ?? '—',
            masked: false,
            copyable: Boolean(relay),
            qr: Boolean(relay),
            launchable: false,
          },
          {
            type: 'single',
            name: i18n('Public key (npub)'),
            description: null,
            value: npub,
            masked: false,
            copyable: true,
            qr: true,
            launchable: false,
          },
          {
            type: 'single',
            name: i18n('Download command'),
            description: i18n(
              'Run with the nf CLI on a computer with Tor running.',
            ),
            value: relay
              ? `ALL_PROXY=socks5h://127.0.0.1:9050 nf search "" --relay ${relay}`
              : '—',
            masked: false,
            copyable: Boolean(relay),
            qr: false,
            launchable: false,
          },
        ],
      },
    }
  },
)

export const exportKey = sdk.Action.withoutInput(
  'export-key',
  async () => ({
    name: i18n('Reveal Secret Key'),
    description: i18n(
      'Show the nsec this relay signs with, to back it up or use it in a Nostr client.',
    ),
    warning: i18n('Anyone with this key can publish as you. Never share it.'),
    allowedStatuses: 'any',
    group: i18n('Advanced'),
    visibility: 'enabled',
  }),
  async () => {
    const key = await storeJson.read((s) => s.secretKey).once()
    if (!key)
      throw new Error(
        i18n('No Nostr key yet. Start the service once to create it.'),
      )
    return {
      version: '1',
      title: i18n('Secret Key'),
      message: null,
      result: {
        type: 'single',
        value: nip19.nsecEncode(hexToBytes(key)),
        masked: true,
        copyable: true,
        qr: false,
        launchable: false,
      },
    }
  },
)

export const importKey = sdk.Action.withInput(
  'import-key',
  async () => ({
    name: i18n('Use My Own Key'),
    description: i18n(
      'Sign with an existing Nostr identity instead of the one created at install.',
    ),
    warning: i18n(
      'The current key is replaced. Reveal and save it first if you may want it back. Things already published stay signed by the old key.',
    ),
    allowedStatuses: 'any',
    group: i18n('Advanced'),
    visibility: 'enabled',
  }),
  InputSpec.of({
    nsec: Value.text({
      name: i18n('Secret key (nsec1… or 64 hex)'),
      required: true,
      masked: true,
      default: null,
      patterns: [
        {
          regex: '^(nsec1[02-9ac-hj-np-z]{58}|[0-9a-fA-F]{64})$',
          description: i18n('Must be an nsec1… key or 64 hex characters'),
        },
      ],
    }),
  }),
  async () => null,
  async ({ effects, input }) => {
    let hex = input.nsec.trim()
    if (hex.startsWith('nsec1')) {
      const d = nip19.decode(hex)
      if (d.type !== 'nsec')
        throw new Error(i18n('Must be an nsec1… key or 64 hex characters'))
      hex = Buffer.from(d.data as Uint8Array).toString('hex')
    }
    hex = hex.toLowerCase()
    getPublicKey(hexToBytes(hex)) // throws on an invalid key
    await storeJson.merge(effects, { secretKey: hex })
  },
)
