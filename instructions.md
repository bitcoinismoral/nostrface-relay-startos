# NostrFace Relay

Your own NostrFace relay, reachable only over Tor. It watches your Gitea and publishes what you mark there as signed Nostr events, so people can find and download your models and datasets without learning where your server is.

## Before you start

Install **Tor** and **Gitea** from the StartOS Marketplace. Both are required.

## First-time setup

1. **Give the relay an onion address.** Open this service, then **Interfaces → Relay**, and add a Tor (onion) address with **SSL turned off**. Tor already encrypts the connection, and the downloaders people use can't check StartOS's own SSL certificate. The relay picks up the address by itself within a minute. Its **Relay** health check then shows your relay address.
   - If you already added an address with SSL on, add it again with SSL off. You can reuse the same onion address.
2. **Create a Gitea token.** In Gitea, go to **Settings → Applications → Generate New Token**. Name it something like `nostrface-relay` and set **Repository**, **Issue** and **User** to **Read**. Leave everything else at **No Access**.
   - Gitea tokens can't be limited to single repositories. A token always covers every repository your account can see, but the relay only publishes repositories you mark with a topic (below).
   - You *can* reuse a token you already made, such as one for builds, as long as it has those three read permissions. A separate read-only token is safer: it can't change anything, and you can revoke it without breaking anything else.
3. **Run "Connect Gitea"** and paste the token. The defaults are a good start.
4. Optionally, run **Relay Settings** to name the relay and set the display name shown in Nostr clients.

If you have more than one onion address without SSL, **Choose Onion Address** lets you pick which one goes into your listings.

## Choosing what gets published

You decide per repository by adding a **topic** in Gitea (repository **Settings → Topics**):

| Topic | What gets published |
| --- | --- |
| `nostrface` | Each release with attached files becomes one listing. A release's files can be model weights, GGUFs, dataset shards, and so on. |
| `nostrface-repo` | All files in the repository (Git LFS included) become one listing, published again whenever the default branch changes. |
| `nostrface-notes` | Each issue **you** open there becomes a Nostr note. Issues opened by anyone else are ignored. |

Add the topic `dataset` as well to list a repository as a dataset instead of a model.

The topic names can be changed in **Connect Gitea**.

### Optional: `nostrface.json`

Put a `nostrface.json` in the root of the repository to control how the listing appears:

```json
{
  "id": "my-org/my-model",
  "title": "My Model 8B Q4",
  "type": "model",
  "license": "apache-2.0",
  "architecture": "llama",
  "quantization": "Q4_K_M",
  "params": "8B",
  "baseModel": "meta-llama/Llama-3.1-8B",
  "categories": ["text-generation"],
  "description": "What it is and how to use it."
}
```

Every field is optional. Without `id`, the listing is named `<your-gitea-user>/<repo>`. Set `id` if you'd rather not show your Gitea username.

## How people connect

Run **Relay Address and Key** to see your relay address (`ws://….onion`) and public key (`npub…`). Share both.

- **Downloading with the nf CLI** (Tor must be running on their computer; use port 9150 instead of 9050 for Tor Browser's Tor):
  `ALL_PROXY=socks5h://127.0.0.1:9050 nf download my-org/my-model --relay ws://YOUR-ADDRESS.onion`
  The `h` in `socks5h` matters: it lets Tor look up the `.onion` address.
  Each file is checked against the SHA-256 hashes signed in your listing.
- **Nostr clients** that support Tor can add the relay address to read your notes and listings.
- **Opening the onion address in Tor Browser** shows an info page with every listing and a `.torrent` file for each.

If **Copy to public NostrFace relays** is on (it is by default), your listings and notes are also sent to the public NostrFace relays through Tor, so they show up in NostrFace search. The download address in each listing is still your onion address.

## What stays private

- The relay and all file downloads are reachable only through your onion address.
- Every connection to a public relay goes through Tor. If Tor is down, the relay waits and retries rather than connecting directly.
- Listings name no trackers, and this service never seeds over BitTorrent, so no peer ever sees your IP address.
- Only files named in a published listing can be downloaded. The rest of Gitea, including private repositories, stays private.
- Anyone can read from the relay. By default only your key can publish to it (change this in **Relay Settings**).

Keep in mind: whatever you write in release notes, issue text or file names is public once it's published. Nostr events can't be reliably taken back.

## Good to know

- **Large files:** files stored with Git LFS (the usual way to keep models in Gitea) are read straight from Gitea's storage, read-only, so they're never copied and need no extra space. Release attachments and non-LFS files are briefly copied while they're hashed, then deleted. Hashing a big model takes a while; **Gitea Sync** shows the progress.
- **Downloads are only as fast as Tor.** Big models take a while for people to fetch.
- **Sync Now** checks Gitea immediately; otherwise it checks every 10 minutes (adjustable).
- **Sync errors:** a problem with one release or repository does not stop the others. **Gitea Sync** names the failed item and the reason. Public relay errors are shown there too. After fixing the problem, use **Sync Now** to retry.
- **Your Nostr key** is created on install. Back it up with **Reveal Secret Key**, or switch to an existing identity with **Use My Own Key**. Both are under Advanced.
