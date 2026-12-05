// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { mockCreate } = vi.hoisted(() => ({ mockCreate: vi.fn() }))

vi.mock('@anthropic-ai/sdk', () => ({
  default: vi.fn().mockImplementation(function () {
    return { messages: { create: vi.fn() }, beta: { messages: { create: mockCreate } } }
  }),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(() => ({})) }))
vi.mock('./log-usage', () => ({ logAiUsage: vi.fn() }))

import { logAiUsage } from './log-usage'
import {
  buildPhotoExtractRequest,
  extractRecipeFromImages,
  PHOTO_IMPORT_MODEL,
  toPhotoRecipe,
  type RecipePhoto,
} from './extract-recipe-from-images'

const PHOTOS: RecipePhoto[] = [
  { mediaType: 'image/jpeg', data: 'AAAA' },
  { mediaType: 'image/png', data: 'BBBB' },
]

const RECIPE = {
  title: 'Zemiaková polievka',
  description: 'Sýta polievka.',
  servings: 4,
  prep_time_min: 15,
  cook_time_min: 30,
  language: 'sk',
  rawIngredients: ['600 g zemiakov', '2 mrkvy'],
  rawSteps: ['Opečieme pór.', 'Pridáme zemiaky.'],
}

function respond(text: string, stop_reason = 'end_turn') {
  mockCreate.mockResolvedValue({
    content: [{ type: 'text', text }],
    stop_reason,
    stop_details: null,
    usage: { input_tokens: 3000, output_tokens: 200 },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('RECIPE_IMPORT_USE_AI', 'true')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('buildPhotoExtractRequest', () => {
  it('sends every photo as an image block, in order, before the instructions', () => {
    const request = buildPhotoExtractRequest(PHOTOS)
    const content = request.messages[0].content as Array<{ type: string; source?: { media_type: string; data: string } }>

    expect(content.map((b) => b.type)).toEqual(['image', 'image', 'text'])
    expect(content[0].source).toMatchObject({ media_type: 'image/jpeg', data: 'AAAA' })
    expect(content[1].source).toMatchObject({ media_type: 'image/png', data: 'BBBB' })
  })

  it('asks for schema-constrained JSON with refusal fallbacks enabled', () => {
    const request = buildPhotoExtractRequest(PHOTOS)

    expect(request.model).toBe(PHOTO_IMPORT_MODEL)
    expect(request.output_config?.format?.type).toBe('json_schema')
    expect(request.fallbacks).toBe('default')
    expect(request.betas).toContain('server-side-fallback-2026-07-01')
  })
})

describe('toPhotoRecipe', () => {
  it('maps the model JSON to the extracted recipe', () => {
    expect(toPhotoRecipe(RECIPE)).toEqual({
      title: 'Zemiaková polievka',
      description: 'Sýta polievka.',
      servings: 4,
      prepTimeMin: 15,
      cookTimeMin: 30,
      language: 'sk',
      rawIngredients: ['600 g zemiakov', '2 mrkvy'],
      rawSteps: ['Opečieme pór.', 'Pridáme zemiaky.'],
    })
  })

  it('drops unusable numbers and language codes', () => {
    const recipe = toPhotoRecipe({ ...RECIPE, servings: 0, prep_time_min: 'ten', cook_time_min: null, language: 'Slovak' })
    expect(recipe).toMatchObject({ servings: null, prepTimeMin: null, cookTimeMin: null, language: null })
  })

  it('keeps a recipe with only one of the lists, for the user to finish in review', () => {
    expect(toPhotoRecipe({ ...RECIPE, rawSteps: [] })?.rawIngredients).toHaveLength(2)
  })

  it('returns null when the photos hold neither ingredients nor steps', () => {
    expect(toPhotoRecipe({ ...RECIPE, rawIngredients: [], rawSteps: [] })).toBeNull()
  })
})

describe('extractRecipeFromImages', () => {
  it('returns null without calling Anthropic when AI is disabled', async () => {
    vi.stubEnv('RECIPE_IMPORT_USE_AI', 'false')

    expect(await extractRecipeFromImages(PHOTOS)).toBeNull()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('returns the recipe read from the photos and logs usage for the household', async () => {
    respond(JSON.stringify(RECIPE))

    const recipe = await extractRecipeFromImages(PHOTOS, 'hh-1')

    expect(recipe?.rawIngredients).toEqual(['600 g zemiakov', '2 mrkvy'])
    expect(logAiUsage).toHaveBeenCalledWith(
      expect.anything(), 'hh-1', 'recipe_photo_extract', { input_tokens: 3000, output_tokens: 200 }
    )
  })

  it('returns null when the model declines', async () => {
    respond('', 'refusal')
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await extractRecipeFromImages(PHOTOS)).toBeNull()
  })

  it('returns null when the reply is not JSON', async () => {
    respond('Sorry, no recipe here.')
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await extractRecipeFromImages(PHOTOS)).toBeNull()
  })

  it('lets API errors through for the caller to report', async () => {
    mockCreate.mockRejectedValue(new Error('overloaded'))

    await expect(extractRecipeFromImages(PHOTOS)).rejects.toThrow('overloaded')
  })
})
