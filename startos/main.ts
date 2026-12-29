import { statusJson, storeJson } from './fileModels/store.json'
import { fmtCount, readDownloadStats } from './downloadStats'
import { i18n } from './i18n'
import { ownOnions } from './onion'
import { primaryUrl } from './primaryUrl'
import { sdk } from './sdk'
import {
  dataMount,
  gatewayPort,
  giteaHostId,
  giteaInternalPort,
  giteaLfsMount,
  giteaLfsSubpath,
  internalRelayPort,
  torSocksHostId,
  torSocksPort,
} from './utils'

export const main = sdk.setupMain(async ({ effects }) => {
  console.info(i18n('Starting NostrFace Relay'))

  const store = await storeJson.read().const(effects)
  if (!store?.secretKey)
    throw new Error(
      i18n('No Nostr key found. Restart the service to create one.'),
    )
  const { gitea, relay, mirror } = store

  // Only a non-SSL onion address is ever used as the public download location.
  // With none chosen yet, use the first one the relay has and remember it.
  const onions = await ownOnions(effects).const()
  let publicUrl = await primaryUrl.bestUsable(effects).const()
  if (!publicUrl && onions.plain.length) {
    publicUrl = onions.plain[0]
    await storeJson.merge(effects, { primaryUrl: publicUrl })
  }
  const onionProblem = publicUrl
    ? null
    : onions.ssl.length
      ? i18n(
          'Your onion address has SSL turned on, which downloaders cannot use. In Interfaces → Relay, add an onion address with SSL turned off (you can reuse the same address).',
        )
      : i18n(
          'No onion address yet. In Interfaces → Relay, add an onion address with SSL turned off.',
        )

  // Gitea, reached over the StartOS bridge (never the internet).
  const giteaUrl = await sdk.host
    .getBridgeAddress(effects, {
      packageId: 'gitea',
      hostId: giteaHostId,
      internalPort: giteaInternalPort,
      // Gitea's http binding publishes a plaintext and a TLS bridge address;
      // the TLS one uses StartOS's own certificate, which Node won't trust.
      ssl: false,
    })
    .const()

  // Tor's SOCKS proxy. Always set: if Tor is down the mirror just waits.
  const torSocks = await sdk.host
    .getBridgeAddress(effects, {
      packageId: 'tor',
      hostId: torSocksHostId,
      internalPort: torSocksPort,
      fallbackPort: torSocksPort,
    })
    .const()

  const env: Record<string, string> = {
    DATA_DIR: dataMount,
    NF_SECRET_KEY: store.secretKey,
    GATEWAY_PORT: String(gatewayPort),
    INTERNAL_RELAY: `ws://127.0.0.1:${internalRelayPort}`,
    RELAY_NAME: relay.name,
    RELAY_DESCRIPTION: relay.description,
    WRITE_POLICY: relay.writePolicy,
    EXTRA_WRITERS: relay.extraWriters.join(','),
    PROFILE_NAME: relay.profileName ?? '',
    PROFILE_ABOUT: relay.profileAbout ?? '',
    PROFILE_LUD16: relay.lightningAddress ?? '',
    TOPIC_RELEASES: gitea.topicReleases,
    TOPIC_REPO: gitea.topicRepo,
    TOPIC_NOTES: gitea.topicNotes,
    PUBLISH_RELEASES: gitea.publishReleases ? '1' : '0',
    PUBLISH_REPO_FILES: gitea.publishRepoFiles ? '1' : '0',
    PUBLISH_PRIVATE: gitea.publishPrivate ? '1' : '0',
    PUBLISH_NOTES: gitea.publishNotes ? '1' : '0',
    ANNOUNCE_LISTINGS: gitea.announceListings ? '1' : '0',
    POLL_MINUTES: String(gitea.pollMinutes),
    MIRROR_ENABLED: mirror.enabled ? '1' : '0',
    MIRROR_RELAYS: mirror.relays.join(','),
    TOR_SOCKS: torSocks ? torSocks.replace(/^[a-z0-9]+:\/\//, '') : '',
  }
  if (publicUrl) env.NF_PUBLIC_URL = publicUrl
  if (giteaUrl && gitea.token) {
    // The bridge address comes back as host:port, with no scheme.
    env.GITEA_URL = /^[a-z]+:\/\//i.test(giteaUrl)
      ? giteaUrl
      : `http://${giteaUrl}`
    env.GITEA_TOKEN = gitea.token
  }

  let mounts = sdk.Mounts.of().mountVolume({
    volume: sdk.volumes.main,
    subpath: null,
    mountpoint: dataMount,
    readonly: false,
  })

  // Read Git LFS files straight from Gitea's storage (read-only, LFS objects
  // only), so big models are never copied. The folder only exists once
  // something has been pushed with LFS, so mount it only if it's there.
  const lfsMount = sdk.Mounts.of().mountDependency({
    dependencyId: 'gitea',
    volumeId: 'main',
    subpath: giteaLfsSubpath,
    mountpoint: giteaLfsMount,
    readonly: true,
  })
  const lfsAvailable = await sdk.SubContainer.withTemp(
    effects,
    { imageId: 'main' },
    lfsMount,
    'check-lfs',
    async () => true,
  ).catch(() => false)
  if (lfsAvailable) {
    mounts = mounts.mountDependency({
      dependencyId: 'gitea',
      volumeId: 'main',
      subpath: giteaLfsSubpath,
      mountpoint: giteaLfsMount,
      readonly: true,
    })
    env.GITEA_LFS_DIR = giteaLfsMount
  }

  const subcontainer = sdk.SubContainer.of(
    effects,
    { imageId: 'main' },
    mounts,
    'nostrface-sub',
  )

  return sdk.Daemons.of(effects)
    .addOneshot('dirs', {
      subcontainer,
      exec: {
        command: [
          'mkdir',
          '-p',
          `${dataMount}/relay`,
          `${dataMount}/state`,
          `${dataMount}/staging`,
          `${dataMount}/torrents`,
        ],
      },
      requires: [],
    })
    .addDaemon('relay', {
      subcontainer,
      exec: {
        command: [
          'nf-relay',
          `--port=${internalRelayPort}`,
          '--host=127.0.0.1',
          `--data=${dataMount}/relay/events.json`,
        ],
        env: { NODE_ENV: 'production' },
      },
      ready: {
        display: null,
        fn: () =>
          sdk.healthCheck.checkPortListening(effects, internalRelayPort, {
            successMessage: i18n('Event store is running'),
            errorMessage: i18n('Event store is not running'),
          }),
      },
      requires: ['dirs'],
    })
    .addDaemon('gateway', {
      subcontainer,
      exec: { command: ['coordinator', 'gateway'], env },
      ready: {
        display: i18n('Relay'),
        fn: () =>
          sdk.healthCheck.checkPortListening(effects, gatewayPort, {
            successMessage: publicUrl
              ? i18n('The relay is accepting connections')
              : i18n(
                  'The relay is running. Choose an onion address to share it.',
                ),
            errorMessage: i18n('The relay is not accepting connections'),
          }),
      },
      requires: ['relay'],
    })
    .addDaemon('sync', {
      subcontainer,
      exec: { command: ['coordinator', 'sync'], env },
      ready: {
        display: null,
        fn: () => ({ result: 'success', message: null }),
      },
      requires: ['gateway'],
    })
    .addHealthCheck('gitea-sync', {
      ready: {
        display: i18n('Gitea Sync'),
        trigger: sdk.trigger.cooldownTrigger(15_000),
        fn: async () => {
          if (!giteaUrl) {
            return {
              result: 'failure',
              message: i18n('Gitea is not installed or not running'),
            }
          }
          if (!gitea.token) {
            return {
              result: 'failure',
              message: i18n('Run the Connect Gitea action to start publishing'),
            }
          }
          const s = await statusJson.read().once()
          // While a listing is being read or hashed, show that instead of the
          // previous cycle's result.
          if (s?.busy) return { result: 'loading', message: s.busy }
          if (!s?.at)
            return {
              result: 'loading',
              message: i18n('Running the first sync'),
            }
          const summary = `${s.listings} listing(s), ${s.notes} note(s), ${s.mirrorPending} waiting for the public relays`
          const notes = s.messages.length ? ` · ${s.messages.join(' · ')}` : ''
          // Anonymous download total for the last 7 days (see Download Stats).
          const { models } = await readDownloadStats().catch(() => ({
            models: [] as { fullWeek: number }[],
          }))
          const week = models.reduce((n, m) => n + m.fullWeek, 0)
          const downloads = models.length
            ? `, ${fmtCount(week)} ${i18n('full downloads this week')}`
            : ''
          return s.ok
            ? { result: 'success', message: summary + downloads + notes }
            : { result: 'failure', message: s.messages.join(' · ') || summary }
        },
      },
      requires: ['sync'],
    })
})
