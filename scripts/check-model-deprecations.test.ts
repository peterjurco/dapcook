import { describe, expect, it } from 'vitest'
import { checkModels, parseModelStatus } from './check-model-deprecations.ts'

const PAGE = `# Model deprecations

## Model status

| API model name | Current state | Deprecated | Tentative retirement date |
| :---- | :---- | :---- | :---- |
| claude-sonnet-5-5 | Active | N/A | Not sooner than September 28, 2027 |
| claude-haiku-4-5-20251001 | Active | N/A | Not sooner than October 15, 2026 |
| claude-opus-4-5-20251101 | Deprecated | November 23, 2026 | January 22, 2027 |
| claude-sonnet-4-5-20250929 | Retired | September 30, 2026 | November 30, 2026 |

## Deprecation history

| Retirement date | Deprecated model | Recommended replacement |
| ----- | ----- | ----- |
| January 22, 2027 | \`claude-opus-4-5-20251101\` | \`claude-opus-5-5\` |
`

const today = new Date('2026-12-05')

describe('parseModelStatus', () => {
  it('reads only the model status table', () => {
    const rows = parseModelStatus(PAGE)
    expect(rows.map((r) => r.id)).toEqual([
      'claude-sonnet-5-5', 'claude-haiku-4-5-20251001', 'claude-opus-4-5-20251101', 'claude-sonnet-4-5-20250929',
    ])
    expect(rows[2]).toEqual({
      id: 'claude-opus-4-5-20251101', state: 'Deprecated', deprecated: 'November 23, 2026', retirement: 'January 22, 2027',
    })
  })

  it('returns nothing when the table is missing', () => {
    expect(parseModelStatus('# Something else')).toEqual([])
  })
})

describe('checkModels', () => {
  const rows = parseModelStatus(PAGE)

  it('passes an active model whose earliest retirement is still ahead', () => {
    expect(checkModels(['claude-sonnet-5-5'], rows, today)).toEqual({ errors: [], warnings: [] })
  })

  it('fails deprecated and retired models', () => {
    const { errors } = checkModels(['claude-opus-4-5-20251101', 'claude-sonnet-4-5-20250929'], rows, today)
    expect(errors).toHaveLength(2)
    expect(errors[0]).toContain('Deprecated')
    expect(errors[1]).toContain('Retired')
  })

  it('fails a model missing from the table, not one only named as a replacement', () => {
    const { errors } = checkModels(['claude-opus-5-5'], rows, today)
    expect(errors[0]).toContain('not in the model status table')
  })

  it('warns when the earliest retirement date has passed', () => {
    const { errors, warnings } = checkModels(['claude-haiku-4-5-20251001'], rows, today)
    expect(errors).toEqual([])
    expect(warnings[0]).toContain('October 15, 2026')
  })

  it('matches an alias to its dated ID', () => {
    const { errors } = checkModels(['claude-opus-4-5'], rows, today)
    expect(errors[0]).toContain('Deprecated')
  })
})
