// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))

import type Anthropic from '@anthropic-ai/sdk'
import { buildStepDivisionRequest, JUDGE_MODEL, judgeStepDivision, stepDivisionPrompt } from './judge'
import { isLegacyResult, runExtractRecipeSuite, suiteSamples, summarize } from './suite'
import type { EvalCase } from './types'

const extract = vi.fn()
const judge = vi.fn()
const client = { messages: { create: extract }, beta: { messages: { create: judge } } } as unknown as Anthropic

const text = (t: string, extra: object = {}) => ({
  content: [{ type: 'text', text: t }], stop_reason: 'end_turn', model: JUDGE_MODEL,
  usage: { input_tokens: 10, output_tokens: 5 }, ...extra,
})
const reply = (rawIngredients: string[], rawSteps: string[]) => text(JSON.stringify({ rawIngredients, rawSteps }))

function sample(id: string, overrides: Partial<EvalCase> = {}): EvalCase {
  return {
    id, prompt: 'extract-recipe', createdAt: '', label: id, source: { url: `https://example.com/${id}` }, meta: {}, runs: [],
    input: { articleText: 'Pancakes. 2 eggs, 1 cup milk. Whisk everything. Fry in a pan.' },
    expected: { rawIngredients: ['2 eggs', '1 cup milk'], rawSteps: ['Whisk everything.', 'Fry in a pan.'] },
    ...overrides,
  }
}

beforeEach(() => vi.clearAllMocks())

describe('step division judge', () => {
  it('sends the prompt with source and numbered steps to Sonnet, with a JSON-schema answer and fallbacks', () => {
    const request = buildStepDivisionRequest('SOURCE TEXT', ['Whisk.', 'Fry.'])
    expect(request.model).toBe('claude-sonnet-5-5')
    expect(request.output_config?.format?.type).toBe('json_schema')
    expect(request.fallbacks).toBe('default')
    expect(stepDivisionPrompt('SOURCE TEXT', ['Whisk.', 'Fry.'])).toContain('<source>\nSOURCE TEXT\n</source>')
    expect(stepDivisionPrompt('SOURCE TEXT', ['Whisk.', 'Fry.'])).toContain('<steps>\n1. Whisk.\n2. Fry.\n</steps>')
  })

  it('reads the verdict, and reports refusals and API errors instead of throwing', async () => {
    judge.mockResolvedValueOnce(text('{"reasoning":"Two clear stages.","pass":true}'))
    expect(await judgeStepDivision(client, 's', ['a'])).toMatchObject({ status: 'pass', reasoning: 'Two clear stages.', servedBy: JUDGE_MODEL })

    judge.mockResolvedValueOnce(text('', { stop_reason: 'refusal' }))
    expect((await judgeStepDivision(client, 's', ['a'])).status).toBe('error')

    judge.mockRejectedValueOnce(new Error('overloaded'))
    expect(await judgeStepDivision(client, 's', ['a'])).toEqual({ status: 'error', error: 'overloaded' })
  })
})

describe('runExtractRecipeSuite', () => {
  it('scores only usable inputs that have an expected output', () => {
    const cases = [sample('a'), sample('b', { expected: null }), sample('c', { inputProblem: 'no ingredients' })]
    expect(suiteSamples(cases).map((c) => c.id)).toEqual(['a'])
  })

  it('runs the production request with the chosen model and judges division when the step content passes', async () => {
    extract.mockResolvedValue(reply(['2 Eggs', '1 cup milk'], ['Whisk everything. Fry in a pan.']))
    judge.mockResolvedValue(text('{"reasoning":"Whisking and frying are separate stages.","pass":false}'))

    const result = await runExtractRecipeSuite([sample('a')], { model: 'claude-haiku-5-5', runsPerSample: 2, client })

    expect(extract).toHaveBeenCalledTimes(2)
    expect(extract.mock.calls[0][0].model).toBe('claude-haiku-5-5')
    expect(extract.mock.calls[0][0].messages[0].content).toContain('Pancakes. 2 eggs')
    expect(result.samples.map((s) => s.attempt)).toEqual([1, 2])
    expect(result.samples[0]).toMatchObject({
      ingredients: { pass: true }, faithfulness: { pass: true }, coverage: { pass: true },
      division: { status: 'fail', reasoning: 'Whisking and frying are separate stages.' },
    })
    expect(summarize(result)).toMatchObject({
      ingredients: { passed: 2, of: 2 }, division: { passed: 0, of: 2 }, allPassed: { passed: 0, of: 2 },
    })
  })

  it('skips the judge when a required step is missing', async () => {
    extract.mockResolvedValue(reply(['2 eggs', '1 cup milk'], ['Whisk everything.']))
    const result = await runExtractRecipeSuite([sample('a')], { model: 'm', runsPerSample: 1, client })
    expect(judge).not.toHaveBeenCalled()
    expect(result.samples[0].coverage).toEqual({ pass: false, missing: ['Fry in a pan.'], extra: [] })
    expect(result.samples[0].division.status).toBe('skipped')
  })

  it('skips the judge when the steps invent text, even if every required step is there', async () => {
    extract.mockResolvedValue(reply(['2 eggs', '1 cup milk'], ['Whisk everything.', 'Fry in a pan.', 'Serve with maple syrup.']))
    const result = await runExtractRecipeSuite([sample('a')], { model: 'm', runsPerSample: 1, client })
    expect(judge).not.toHaveBeenCalled()
    expect(result.samples[0]).toMatchObject({
      coverage: { pass: true }, faithfulness: { pass: false, extra: ['Serve with maple syrup.'] },
    })
  })

  it('still summarizes results saved with the old word-for-word step check', () => {
    const old = {
      id: 'x', prompt: 'extract-recipe' as const, createdAt: '', model: 'm', judgeModel: 'j', runsPerSample: 1,
      samples: [{
        caseId: 'a', label: 'a', url: null, attempt: 1, output: null, rawText: '', usage: { input_tokens: 0, output_tokens: 0 }, durationMs: 0,
        ingredients: { pass: true, missing: [], extra: [] }, completeness: { pass: true, missing: [], extra: [] },
        division: { status: 'pass' as const },
      }],
    }
    expect(isLegacyResult(old)).toBe(true)
    expect(summarize(old)).toMatchObject({ completeness: { passed: 1, of: 1 }, allPassed: { passed: 1, of: 1 }, coverage: { of: 0 } })
  })

  it('records an extraction failure or unusable reply on the sample', async () => {
    extract.mockRejectedValueOnce(new Error('rate limited')).mockResolvedValueOnce(text('Sorry, no recipe here'))
    const result = await runExtractRecipeSuite([sample('a'), sample('b')], { model: 'm', runsPerSample: 1, client })
    expect(result.samples.map((s) => s.error)).toEqual(['rate limited', 'No JSON found'])
    expect(result.samples.every((s) => !s.ingredients.pass && s.division.status === 'skipped')).toBe(true)
    expect(summarize(result).errors).toBe(2)
  })
})
