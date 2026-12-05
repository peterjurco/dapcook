/**
 * Checks every Claude model the app uses (src/lib/ai/models.ts) against the
 * "Model status" table on Anthropic's model deprecations page. Fails when a
 * model is deprecated, retired or missing from the table; warns when a model's
 * "not sooner than" retirement date has passed, because it can then be
 * deprecated at any time. Run weekly by .github/workflows/model-deprecations.yml.
 *
 *   node scripts/check-model-deprecations.ts
 */
import { allModelIds } from '../src/lib/ai/models.ts'

export const DEPRECATIONS_URL = 'https://platform.claude.com/docs/en/about-claude/model-deprecations'

export interface ModelStatus {
  id: string
  state: string
  deprecated: string
  retirement: string
}

/** Rows of the "Model status" table in the page's markdown. */
export function parseModelStatus(markdown: string): ModelStatus[] {
  const section = markdown.split(/^## Model status\s*$/m)[1]?.split(/^## /m)[0] ?? ''
  return section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim().replace(/`/g, '')))
    .filter((cells) => cells.length >= 4 && cells[0].startsWith('claude-'))
    .map(([id, state, deprecated, retirement]) => ({ id, state, deprecated, retirement }))
}

export interface CheckResult {
  errors: string[]
  warnings: string[]
}

export function checkModels(ids: readonly string[], rows: readonly ModelStatus[], today: Date): CheckResult {
  const errors: string[] = []
  const warnings: string[] = []
  for (const id of ids) {
    // An alias such as claude-haiku-4-5 is listed under its dated ID.
    const row = rows.find((r) => r.id === id) ?? rows.find((r) => r.id.startsWith(`${id}-`))
    if (!row) {
      errors.push(`${id} is not in the model status table; check the ID or the page.`)
      continue
    }
    if (row.state !== 'Active') {
      errors.push(`${id} is ${row.state} (deprecated ${row.deprecated}, retirement ${row.retirement}). Move to a newer model.`)
      continue
    }
    const earliest = row.retirement.match(/^Not sooner than (.+)$/)?.[1]
    if (earliest && Date.parse(earliest) <= today.getTime()) {
      warnings.push(`${id} is Active, but its earliest retirement date (${earliest}) has passed, so it can be deprecated at any time.`)
    }
  }
  return { errors, warnings }
}

async function main(): Promise<void> {
  const response = await fetch(`${DEPRECATIONS_URL}.md`)
  if (!response.ok) {
    console.error(`::error::Fetching ${DEPRECATIONS_URL}.md failed: HTTP ${response.status}`)
    process.exit(1)
  }
  const rows = parseModelStatus(await response.text())
  // A table this short means the page changed shape and the check would pass blindly.
  if (rows.length < 5) {
    console.error(`::error::Found only ${rows.length} rows in the model status table at ${DEPRECATIONS_URL}; the page format may have changed.`)
    process.exit(1)
  }

  const ids = allModelIds()
  const { errors, warnings } = checkModels(ids, rows, new Date())
  for (const w of warnings) console.log(`::warning::${w}`)
  for (const e of errors) console.log(`::error::${e}`)
  console.log(`Checked ${ids.length} models against ${rows.length} rows: ${errors.length} errors, ${warnings.length} warnings.`)
  if (errors.length > 0) {
    console.log(`See ${DEPRECATIONS_URL} and update src/lib/ai/models.ts.`)
    process.exit(1)
  }
}

if (process.argv[1]?.endsWith('check-model-deprecations.ts')) {
  void main()
}
