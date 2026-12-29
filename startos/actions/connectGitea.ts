import { giteaDefaults, storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'

const { InputSpec, Value } = sdk

const topicPattern = {
  regex: '^[a-z0-9][a-z0-9-]{0,34}$',
  description: i18n('Gitea topics are lowercase letters, numbers and dashes'),
}

export const inputSpec = InputSpec.of({
  token: Value.text({
    name: i18n('Gitea access token'),
    description: i18n(
      'In Gitea, open Settings → Applications → Generate New Token. Give it read access to Repository, Issue and User. The relay only ever reads from Gitea.',
    ),
    required: true,
    masked: true,
    default: null,
  }),
  publishReleases: Value.toggle({
    name: i18n('Publish release attachments'),
    description: i18n(
      'Each release (with attached files) in a repository with the release topic becomes a NostrFace listing.',
    ),
    default: giteaDefaults.publishReleases,
  }),
  topicReleases: Value.text({
    name: i18n('Release topic'),
    required: true,
    default: giteaDefaults.topicReleases,
    patterns: [topicPattern],
  }),
  publishRepoFiles: Value.toggle({
    name: i18n('Publish repository files'),
    description: i18n(
      'Every file (Git LFS included) in a repository with the repository topic becomes a listing, re-published whenever the default branch changes.',
    ),
    default: giteaDefaults.publishRepoFiles,
  }),
  topicRepo: Value.text({
    name: i18n('Repository topic'),
    required: true,
    default: giteaDefaults.topicRepo,
    patterns: [topicPattern],
  }),
  publishPrivate: Value.toggle({
    name: i18n('Allow private repositories'),
    description: i18n(
      'Off by default. When enabled, private repositories owned by your account can be published if they carry one of the topics above. Everything published is public.',
    ),
    default: giteaDefaults.publishPrivate,
  }),
  publishNotes: Value.toggle({
    name: i18n('Publish issues as notes'),
    description: i18n(
      'Issues you open in a repository with the notes topic are posted as Nostr notes. Issues opened by anyone else are ignored.',
    ),
    default: giteaDefaults.publishNotes,
  }),
  topicNotes: Value.text({
    name: i18n('Notes topic'),
    required: true,
    default: giteaDefaults.topicNotes,
    patterns: [topicPattern],
  }),
  announceListings: Value.toggle({
    name: i18n('Announce new listings'),
    description: i18n(
      'Also post a short note with download instructions for each new listing.',
    ),
    default: giteaDefaults.announceListings,
  }),
  pollMinutes: Value.number({
    name: i18n('Check Gitea every'),
    required: true,
    default: giteaDefaults.pollMinutes,
    min: 1,
    max: 1440,
    integer: true,
    units: i18n('minutes'),
  }),
})

export const connectGitea = sdk.Action.withInput(
  'connect-gitea',
  async () => ({
    name: i18n('Connect Gitea'),
    description: i18n(
      'Choose what the relay publishes from Gitea, and how often it checks.',
    ),
    warning: i18n(
      'Anything you publish is public and signed with this relay’s Nostr key, and it cannot be reliably unpublished. Only repositories owned by your Gitea account are eligible. Private repositories are ignored unless you explicitly enable Allow private repositories.',
    ),
    allowedStatuses: 'any',
    group: null,
    visibility: 'enabled',
  }),
  inputSpec,
  async () => {
    const g = await storeJson.read((s) => s.gitea).once()
    return g ? { ...g, token: g.token ?? undefined } : null
  },
  async ({ effects, input }) =>
    storeJson.merge(effects, {
      gitea: { ...input, token: input.token.trim() },
    }),
)
