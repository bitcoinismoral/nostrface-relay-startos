import {
  mirrorDefaults,
  relayDefaults,
  storeJson,
} from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'

const { InputSpec, Value, List } = sdk

const npubPattern = {
  regex: '^(npub1[02-9ac-hj-np-z]{58}|[0-9a-f]{64})$',
  description: i18n('Must be an npub1… key or 64 hex characters'),
}

export const inputSpec = InputSpec.of({
  name: Value.text({
    name: i18n('Relay name'),
    required: true,
    default: relayDefaults.name,
  }),
  description: Value.textarea({
    name: i18n('Relay description'),
    required: true,
    default: relayDefaults.description,
  }),
  profileName: Value.text({
    name: i18n('Nostr display name'),
    description: i18n(
      'Shown next to your listings and notes in Nostr clients. Leave empty to publish no profile.',
    ),
    required: false,
    default: null,
  }),
  profileAbout: Value.textarea({
    name: i18n('Nostr profile bio'),
    required: false,
    default: null,
  }),
  lightningAddress: Value.text({
    name: i18n('Lightning address (for zaps)'),
    description: i18n(
      'Where zaps to your listings and notes are paid, for example the address Alby Hub gives you. It must support Nostr zaps. Leave empty to receive no zaps.',
    ),
    required: false,
    default: null,
    placeholder: 'name@getalby.com',
    patterns: [
      {
        regex: '^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
        description: i18n('Must look like name@domain.com'),
      },
    ],
  }),
  writePolicy: Value.select({
    name: i18n('Who can publish to this relay'),
    description: i18n(
      '- Only me: anyone can read, but only this relay’s key (and the keys below) can write\n- Anyone: an open relay for NostrFace listings, comments and reports',
    ),
    default: relayDefaults.writePolicy,
    values: { owner: i18n('Only me'), open: i18n('Anyone') },
  }),
  extraWriters: Value.list(
    List.text(
      {
        name: i18n('Other keys allowed to publish'),
        description: i18n(
          'For example the key you use in your own Nostr client.',
        ),
        default: [],
      },
      { patterns: [npubPattern], placeholder: 'npub1…' },
    ),
  ),
  mirrorEnabled: Value.toggle({
    name: i18n('Copy to public NostrFace relays'),
    description: i18n(
      'Off by default. When enabled, sends your listings, notes, profile and their onion download address to the relays below through Tor. Their contents become public.',
    ),
    default: mirrorDefaults.enabled,
  }),
  mirrorRelays: Value.list(
    List.text(
      {
        name: i18n('Public relays'),
        default: mirrorDefaults.relays,
      },
      {
        patterns: [
          {
            regex: '^wss?://[^\\s/]+(/.*)?$',
            description: i18n('Must be a ws:// or wss:// address'),
          },
        ],
        placeholder: 'wss://relay.example.com',
      },
    ),
  ),
})

export const relaySettings = sdk.Action.withInput(
  'relay-settings',
  async () => ({
    name: i18n('Relay Settings'),
    description: i18n(
      'Name the relay, set your Nostr profile, decide who may publish, and choose public relays to copy to.',
    ),
    warning: i18n(
      'Enabling public mirroring publishes signed events and the onion address in their download links to every listed relay. This cannot be reliably undone. Existing events are not withdrawn when mirroring is disabled.',
    ),
    allowedStatuses: 'any',
    group: null,
    visibility: 'enabled',
  }),
  inputSpec,
  async () => {
    const s = await storeJson.read().once()
    if (!s) return null
    return {
      ...s.relay,
      profileName: s.relay.profileName ?? undefined,
      profileAbout: s.relay.profileAbout ?? undefined,
      lightningAddress: s.relay.lightningAddress ?? undefined,
      mirrorEnabled: s.mirror.enabled,
      mirrorRelays: s.mirror.relays,
    }
  },
  async ({ effects, input }) => {
    const { mirrorEnabled, mirrorRelays, ...relay } = input
    await storeJson.merge(effects, {
      relay: {
        ...relay,
        profileName: relay.profileName ?? null,
        profileAbout: relay.profileAbout ?? null,
        lightningAddress: relay.lightningAddress?.trim().toLowerCase() || null,
      },
      mirror: { enabled: mirrorEnabled, relays: mirrorRelays },
    })
  },
)
