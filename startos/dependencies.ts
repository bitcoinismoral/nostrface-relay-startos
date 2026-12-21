import { i18n } from './i18n'
import { sdk } from './sdk'

const gitea = sdk.Dependency.required('gitea', {
  description: i18n(
    'Source of the releases, repositories and issues this relay publishes',
  ),
  metadata: {
    title: 'Gitea',
    icon: 'https://raw.githubusercontent.com/Start9Labs/gitea-startos/master/icon.svg',
  },
  versionRange: '*',
  kind: 'running',
  healthChecks: ['primary'],
})

const tor = sdk.Dependency.required('tor', {
  description: i18n(
    'Gives the relay its onion address and carries every connection to the public relays',
  ),
  metadata: {
    title: 'Tor',
    icon: 'https://raw.githubusercontent.com/Start9Labs/tor-startos/master/icon.svg',
  },
  versionRange: '*',
  kind: 'running',
  healthChecks: ['tor'],
})

export const dependencies = sdk.Dependencies.of()
  .addDependency(gitea)
  .addDependency(tor)
