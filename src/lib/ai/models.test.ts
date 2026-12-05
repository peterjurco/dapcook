// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : []
  })
}

describe('model IDs', () => {
  it('appear only in src/lib/ai/models.ts, so the weekly deprecation check sees them all', () => {
    const offenders = sourceFiles(path.resolve('src'))
      .filter((file) => !file.endsWith(path.join('lib', 'ai', 'models.ts')))
      .filter((file) => /['"`]claude-[a-z0-9.-]+['"`]/.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(process.cwd(), file))
    expect(offenders).toEqual([])
  })
})
