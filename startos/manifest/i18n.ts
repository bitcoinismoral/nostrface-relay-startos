export const short = {
  en_US:
    'Unofficial, Tor-only NostrFace relay that publishes your Gitea models, datasets and notes',
}

export const long = {
  en_US:
    'Runs an independent, unofficial public Nostr relay for NostrFace, the network for sharing open-weight AI models and datasets, reachable only through your onion address. It watches your Gitea: release attachments and tagged repositories become signed NostrFace listings, and issues in a notes repository become Nostr posts. Files are streamed to downloaders straight from Gitea over Tor, with no BitTorrent seeding, so your IP address and location stay private. Your listings can also be copied to the public NostrFace relays through Tor.',
}
