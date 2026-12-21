import { setupManifest } from '@start9labs/start-sdk'
import { long, short } from './i18n'

export const manifest = setupManifest({
  id: 'nostrface-relay',
  title: 'NostrFace Relay',
  license: 'MIT',
  packageRepo: 'https://github.com/bitcoinismoral/nostrface-relay-startos',
  upstreamRepo: 'https://github.com/nostrface/nostrface',
  marketingUrl: 'https://nostrface.co/cli',
  donationUrl: null,
  description: { short, long },
  volumes: ['main', 'startos'],
  images: {
    main: {
      source: { dockerBuild: { dockerfile: 'Dockerfile' } },
      arch: ['x86_64', 'aarch64'],
    },
  },
})
