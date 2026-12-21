import { fmtBytes, fmtCount, readDownloadStats } from '../downloadStats'
import { i18n } from '../i18n'
import { sdk } from '../sdk'

export const downloadStats = sdk.Action.withoutInput(
  'download-stats',
  async () => ({
    name: i18n('Download Stats'),
    description: i18n(
      'How much of each model has been downloaded through your relay. Only totals are counted: nothing about who downloaded.',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: null,
    visibility: 'enabled',
  }),
  async () => {
    const { since, models } = await readDownloadStats()
    const intro = i18n(
      'Full downloads = data sent ÷ model size, so two people who each fetched half a model count as 1. Only downloads through this relay are counted.',
    )
    if (!models.length) {
      return {
        version: '1',
        title: i18n('Download Stats'),
        message: `${i18n('No downloads yet.')} ${intro}`,
        result: null,
      }
    }
    return {
      version: '1',
      title: i18n('Download Stats'),
      message: since ? `${i18n('Counting since')} ${since}. ${intro}` : intro,
      result: {
        type: 'group',
        value: models.map((m) => ({
          type: 'single' as const,
          name: m.title || m.modelId,
          description: m.modelId,
          value: [
            `${fmtCount(m.full)} ${i18n('full downloads')}`,
            `${fmtCount(m.fullWeek)} ${i18n('this week')}`,
            `${fmtBytes(m.bytes)} ${i18n('sent')}`,
            `${m.torrents} ${i18n('.torrent fetches')}`,
            m.last ? `${i18n('last')} ${m.last}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
          masked: false,
          copyable: false,
          qr: false,
          launchable: false,
        })),
      },
    }
  },
)
