import { T } from '@start9labs/start-sdk'
import { sdk } from './sdk'
import { relayHostId, relayInterfaceId } from './utils'

export type Onions = {
  /** onion URLs without SSL: the only kind downloaders can use */
  plain: string[]
  /** onion URLs with SSL: StartOS's own certificate, which downloaders can't verify */
  ssl: string[]
}

/** The relay interface's onion addresses, split by SSL. Reactive with `.const()`. */
export function ownOnions(effects: T.Effects) {
  return sdk.host.getOwn(effects, relayHostId, (host): Onions => {
    const iface =
      host &&
      Object.values(host.bindings)
        .flatMap((b) => Object.values(b.interfaces))
        .find((i) => i.id === relayInterfaceId)
    if (!iface) return { plain: [], ssl: [] }
    const onion = iface.addressInfo.filter({
      predicate: (h) => h.hostname.endsWith('.onion'),
    })
    return {
      plain: onion.filter({ predicate: (h) => !h.ssl }).format('urlstring'),
      ssl: onion.filter({ predicate: (h) => h.ssl }).format('urlstring'),
    }
  })
}
