import { listingsJson, statsJson } from './fileModels/store.json'

export type ModelStats = {
  modelId: string
  title: string
  /** bytes served ÷ listing size: whole-model downloads, estimated */
  full: number
  fullWeek: number
  bytes: number
  torrents: number
  last: string | null
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10)

/** Per-model totals (all revisions of a model id added together), busiest first. */
export async function readDownloadStats(): Promise<{
  since: string
  models: ModelStats[]
}> {
  const stats = await statsJson.read().once()
  const listings = (await listingsJson.read().once()) ?? {}
  const weekAgo = dayKey(new Date(Date.now() - 6 * 864e5))
  const byModel = new Map<string, ModelStats>()
  for (const [key, s] of Object.entries(stats?.listings ?? {})) {
    const l = listings[key]
    if (!l) continue
    const size = l.size || 1
    const week = Object.entries(s.days)
      .filter(([d]) => d >= weekAgo)
      .reduce((n, [, b]) => n + b, 0)
    const m = byModel.get(l.modelId) ?? {
      modelId: l.modelId,
      title: l.title,
      full: 0,
      fullWeek: 0,
      bytes: 0,
      torrents: 0,
      last: null,
    }
    m.full += s.bytes / size
    m.fullWeek += week / size
    m.bytes += s.bytes
    m.torrents += s.torrents
    if (s.last && (!m.last || s.last > m.last)) m.last = s.last
    byModel.set(l.modelId, m)
  }
  return {
    since: stats?.since ?? '',
    models: [...byModel.values()].sort((a, b) => b.full - a.full),
  }
}

export const fmtBytes = (n: number) =>
  n >= 1e12
    ? `${(n / 1e12).toFixed(2)} TB`
    : n >= 1e9
      ? `${(n / 1e9).toFixed(1)} GB`
      : n >= 1e6
        ? `${(n / 1e6).toFixed(0)} MB`
        : `${Math.round(n / 1e3)} KB`

export const fmtCount = (n: number) =>
  n < 10 ? n.toFixed(1) : String(Math.round(n))
