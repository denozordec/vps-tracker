import { describe, expect, it } from 'vitest'
import type { Filter } from '@/components/reui/filters'
import { filterCensorcheckRuns, groupRunsByService, collectServiceColumns, collectProbeColumns, shortHostLabel } from './blocking-filters'
import { probeFixture as run } from '@/test/censorcheck'
import { runHosterLabel } from './types'

describe('filterCensorcheckRuns', () => {
  it('фильтрует по статусу сервиса', () => {
    const filters: Filter[] = [
      { id: '1', field: 'status', operator: 'is_any_of', values: ['blocked'] },
    ]
    expect(filterCensorcheckRuns([run()], filters)).toHaveLength(1)
    expect(
      filterCensorcheckRuns([run()], [
        { id: '1', field: 'status', operator: 'is_any_of', values: ['timeout'] },
      ]),
    ).toHaveLength(0)
  })

  it('ищет по IP и DNS', () => {
    const filters: Filter[] = [
      { id: '1', field: 'q', operator: 'contains', values: ['edge.example'] },
    ]
    expect(filterCensorcheckRuns([run()], filters)).toHaveLength(1)
    expect(
      filterCensorcheckRuns([run()], [
        { id: '1', field: 'q', operator: 'contains', values: ['missing'] },
      ]),
    ).toHaveLength(0)
  })

  it('фильтрует по хостеру из прогона, если инвентарь пуст', () => {
    const unmatched = run({
      matchedVpsId: null,
      vps: null,
      detectedHoster: 'DigitalOcean',
    })
    expect(
      filterCensorcheckRuns([unmatched], [
        { id: '1', field: 'hoster', operator: 'contains', values: ['digital'] },
      ]),
    ).toHaveLength(1)
    expect(
      filterCensorcheckRuns([unmatched], [
        { id: '1', field: 'hoster', operator: 'contains', values: ['hetzner'] },
      ]),
    ).toHaveLength(0)
  })
})

describe('runHosterLabel', () => {
  it('предпочитает имя из инвентаря', () => {
    expect(runHosterLabel(run())).toBe('Hoster')
    expect(runHosterLabel(run({ detectedHoster: 'Hetzner' }))).toBe('Hoster')
  })

  it('берёт detectedHoster если VPS не сматчен', () => {
    expect(runHosterLabel(run({ matchedVpsId: null, vps: null, detectedHoster: 'Hetzner' }))).toBe(
      'Hetzner',
    )
  })
})

describe('groupRunsByService', () => {
  it('собирает пробы по сервису', () => {
    const groups = groupRunsByService([run()])
    expect(groups.map((g) => g.serviceKey)).toEqual(['netflix.com', 'youtube.com'])
    expect(groups[1]?.probes[0]?.status).toBe('blocked')
    expect(groups[1]?.probes[0]?.httpStatus).toBe(-1)
  })
})

describe('collectServiceColumns', () => {
  it('ставит канонические сервисы первыми и custom в конец', () => {
    const cols = collectServiceColumns([
      run({
        results: [
          ...(run().results ?? []),
          {
            id: 'r3',
            runId: 'ccrun-1',
            serviceKey: 'custom.example',
            serviceLabel: 'custom.example',
            category: 'custom',
            status: 'available',
            httpStatus: 200,
            detail: null,
          },
        ],
      }),
    ])
    expect(cols[0]?.key).toBe('youtube.com')
    expect(cols.map((c) => c.key)).toContain('netflix.com')
    expect(cols.at(-1)?.key).toBe('custom.example')
  })
})

describe('collectProbeColumns', () => {
  it('берёт dns как короткий header', () => {
    expect(collectProbeColumns([run()])[0]).toMatchObject({
      key: 'ccrun-1',
      label: 'edge.example',
      title: 'edge.example.com',
    })
  })
})

describe('shortHostLabel', () => {
  it('отрезает типичный TLD', () => {
    expect(shortHostLabel('youtube.com')).toBe('youtube')
    expect(shortHostLabel('api.telegram.org')).toBe('telegram')
    expect(shortHostLabel('redirector.googlevideo.com')).toBe('googlevideo')
  })
})

