// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from './route'
import type { ImportEvent } from './route'
import { mockTranslate } from '@/test/mockMessages'
import type { TranslationValues } from 'use-intl'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/scraper', () => ({ scrapeRecipe: vi.fn() }))
vi.mock('@/lib/ai/parse-recipe', () => ({ parseRecipeData: vi.fn() }))
vi.mock('@/lib/ai/transform-recipe', () => ({ transformRecipe: vi.fn() }))
vi.mock('@/lib/ai/extract-recipe-from-images', () => ({
  extractRecipeFromImages: vi.fn(),
  PHOTO_MEDIA_TYPES: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
}))
vi.mock('next-intl/server', () => ({
  getTranslations: async ({ namespace }: { namespace: string }) => (key: string, values?: TranslationValues) =>
    mockTranslate(namespace, key, values),
}))

import { createClient } from '@/lib/supabase/server'
import { scrapeRecipe } from '@/lib/scraper'
import { parseRecipeData } from '@/lib/ai/parse-recipe'
import { transformRecipe } from '@/lib/ai/transform-recipe'
import { extractRecipeFromImages } from '@/lib/ai/extract-recipe-from-images'
import { authMock } from '@/test/authMock'

const mockUser = { id: 'user-1' }

function makeSingleChain(resolvedData: unknown) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data: resolvedData }),
  }
}

function makeSelectChain(resolvedData: unknown) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    then: (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ data: resolvedData }).then(resolve),
  }
}

function makeSupabase(
  user: typeof mockUser | null = mockUser,
  household: { preferred_language: string; preferred_units: string; translation_enabled?: boolean } | null = {
    preferred_language: 'en',
    preferred_units: 'metric',
    translation_enabled: false,
  }
) {
  const fromMap: Record<string, unknown> = {
    profiles: makeSingleChain({ household_id: 'hh-1' }),
    recipes: makeSelectChain([]),
    tags: makeSelectChain([]),
    households: makeSingleChain(household),
  }
  return {
    auth: authMock(user),
    from: vi.fn((table: string) => fromMap[table] ?? makeSingleChain(null)),
  }
}

const rawScraped = {
  title: 'Pasta',
  description: 'Yummy',
  source_url: 'https://example.com/pasta',
  image_url: 'https://example.com/img.jpg',
  prep_time_min: 10,
  cook_time_min: 20,
  servings: 2,
  tags: ['italian'],
  partial: false,
  rawIngredients: ['200g pasta', '100g sauce'],
  rawSteps: ['Boil pasta', 'Add sauce'],
}

const parsedParts = {
  ingredients: [{ id: 'i1', quantity: 200, unit: 'g', name: 'pasta', notes: '' }],
  steps: [{ id: 's1', order: 1, text: 'Boil pasta' }],
}

const imperialParts = {
  ingredients: [{ id: 'i1', quantity: 2, unit: 'cups', name: 'pasta', notes: '' }],
  steps: parsedParts.steps,
}

function req(body: unknown) {
  return new NextRequest('http://localhost/api/recipes/import', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

async function collectEvents(res: Response): Promise<ImportEvent[]> {
  const text = await res.text()
  return text
    .split('\n\n')
    .filter(chunk => chunk.startsWith('data: '))
    .map(chunk => JSON.parse(chunk.slice(6)) as ImportEvent)
}

function getDoneEvent(events: ImportEvent[]) {
  return events.find(e => e.type === 'done') as Extract<ImportEvent, { type: 'done' }> | undefined
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockResolvedValue(makeSupabase() as unknown as Awaited<ReturnType<typeof createClient>>)
  vi.mocked(scrapeRecipe).mockResolvedValue({ raw: rawScraped } as Awaited<ReturnType<typeof scrapeRecipe>>)
  vi.mocked(parseRecipeData).mockResolvedValue(parsedParts)
  vi.mocked(transformRecipe).mockImplementation(async (content) => content)
})

describe('POST /api/recipes/import', () => {
  it('returns 401 when unauthenticated', async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase(null) as unknown as Awaited<ReturnType<typeof createClient>>)
    const res = await POST(req({ url: 'https://example.com' }))
    expect(res.status).toBe(401)
  })

  it('returns 400 when URL is missing', async () => {
    const res = await POST(req({}))
    expect(res.status).toBe(400)
    const body = await res.json() as { error: string }
    expect(body.error).toContain('URL')
  })

  it('returns 400 for invalid URL format', async () => {
    const res = await POST(req({ url: 'not-a-url' }))
    expect(res.status).toBe(400)
  })

  it('streams text/event-stream on valid request', async () => {
    const res = await POST(req({ url: 'https://example.com/pasta' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')
  })

  it('emits scraping and parsing step events', async () => {
    const res = await POST(req({ url: 'https://example.com/pasta' }))
    const events = await collectEvents(res)
    const steps = events.filter(e => e.type === 'step').map(e => (e as Extract<ImportEvent, { type: 'step' }>).key)
    expect(steps).toContain('scraping')
    expect(steps).toContain('parsing')
  })

  it('calls scrapeRecipe with the household id and an onExtracting callback', async () => {
    await POST(req({ url: 'https://example.com/pasta' }))
    expect(vi.mocked(scrapeRecipe)).toHaveBeenCalledWith(
      'https://example.com/pasta',
      expect.objectContaining({ householdId: 'hh-1', onExtracting: expect.any(Function) })
    )
  })

  it('emits an extracting step event when the scraper reports it', async () => {
    vi.mocked(scrapeRecipe).mockImplementation(async (_url, options) => {
      options?.onExtracting?.()
      return { raw: rawScraped }
    })
    const res = await POST(req({ url: 'https://example.com/pasta' }))
    const events = await collectEvents(res)
    const steps = events.filter(e => e.type === 'step').map(e => (e as Extract<ImportEvent, { type: 'step' }>).key)
    expect(steps).toContain('extracting')
  })

  it('returns draft in done event on successful scrape', async () => {
    const res = await POST(req({ url: 'https://example.com/pasta' }))
    const events = await collectEvents(res)
    const done = getDoneEvent(events)
    expect(done).toBeDefined()
    expect(done!.draft.title).toBe('Pasta')
    expect(done!.draft.ingredients).toEqual(parsedParts.ingredients)
    expect(done!.draft.steps).toEqual(parsedParts.steps)
  })

  it('emits a categorized error event when scrape throws', async () => {
    vi.mocked(scrapeRecipe).mockRejectedValue(new Error('Failed to fetch URL: 403 Forbidden'))
    const res = await POST(req({ url: 'https://example.com/recipe' }))
    const events = await collectEvents(res)
    const errorEvent = events.find(e => e.type === 'error') as Extract<ImportEvent, { type: 'error' }> | undefined
    expect(errorEvent?.error).toContain('blocking automated imports')
  })

  it('passes raw ingredients and steps to parseRecipeData', async () => {
    await collectEvents(await POST(req({ url: 'https://example.com/pasta' })))
    expect(vi.mocked(parseRecipeData)).toHaveBeenCalledWith(
      rawScraped.rawIngredients,
      rawScraped.rawSteps,
      'hh-1',
      { title: 'Pasta', householdTags: [], language: 'en' }
    )
  })

  it('passes household tags to parsing and forwards suggested tags to the draft', async () => {
    const supabase = makeSupabase()
    const defaultFrom = supabase.from.getMockImplementation()!
    supabase.from.mockImplementation((table: string) => {
      if (table === 'recipes') return makeSelectChain([{ tags: ['Pasta', 'quick'] }])
      if (table === 'tags') return makeSelectChain([{ name: 'dinner' }])
      return defaultFrom(table)
    })
    vi.mocked(createClient).mockResolvedValue(supabase as unknown as Awaited<ReturnType<typeof createClient>>)
    vi.mocked(parseRecipeData).mockResolvedValue({
      ...parsedParts,
      suggestedTags: { existing: ['pasta'], new: 'italian' },
    })

    const events = await collectEvents(await POST(req({ url: 'https://example.com/pasta' })))

    expect(parseRecipeData).toHaveBeenCalledWith(
      rawScraped.rawIngredients,
      rawScraped.rawSteps,
      'hh-1',
      { title: 'Pasta', householdTags: ['dinner', 'pasta', 'quick'], language: 'en' }
    )
    expect(getDoneEvent(events)?.draft.suggestedTags).toEqual({ existing: ['pasta'], new: 'italian' })
  })

  it('skips transformRecipe when ingredient units already match preferred_units', async () => {
    // default household: translation_enabled: false, preferred_units: 'metric'; parsed units are grams
    const res = await POST(req({ url: 'https://example.com/pasta' }))
    const events = await collectEvents(res)
    const steps = events.filter(e => e.type === 'step').map(e => (e as Extract<ImportEvent, { type: 'step' }>).key)
    expect(steps).not.toContain('converting')
    expect(vi.mocked(transformRecipe)).not.toHaveBeenCalled()
    expect(getDoneEvent(events)!.draft.ingredients).toEqual(parsedParts.ingredients)
  })

  it('calls transformRecipe with only targetUnits when units differ and translation_enabled is false', async () => {
    vi.mocked(parseRecipeData).mockResolvedValue(imperialParts)
    const res = await POST(req({ url: 'https://example.com/pasta' }))
    const events = await collectEvents(res)
    const steps = events.filter(e => e.type === 'step').map(e => (e as Extract<ImportEvent, { type: 'step' }>).key)
    expect(steps).toContain('converting')
    expect(vi.mocked(transformRecipe)).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Pasta' }),
      { targetUnits: 'metric' },
      'hh-1'
    )
  })

  it('skips transformRecipe when household has no preferences', async () => {
    vi.mocked(createClient).mockResolvedValue(
      makeSupabase(mockUser, null) as unknown as Awaited<ReturnType<typeof createClient>>
    )
    await POST(req({ url: 'https://example.com/pasta' }))
    expect(vi.mocked(transformRecipe)).not.toHaveBeenCalled()
  })

  it('emits translating step and calls transformRecipe when translation_enabled', async () => {
    vi.mocked(createClient).mockResolvedValue(
      makeSupabase(mockUser, { preferred_language: 'sk', preferred_units: 'metric', translation_enabled: true }) as unknown as Awaited<ReturnType<typeof createClient>>
    )
    const res = await POST(req({ url: 'https://example.com/pasta' }))
    const events = await collectEvents(res)
    const steps = events.filter(e => e.type === 'step').map(e => (e as Extract<ImportEvent, { type: 'step' }>).key)
    expect(steps).toContain('translating')
    const translating = events.find(e => e.type === 'step' && e.key === 'translating') as Extract<ImportEvent, { type: 'step' }>
    expect(translating.message).toBe('Translating to Slovak...')
    expect(vi.mocked(transformRecipe)).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Pasta' }),
      { targetLanguage: 'sk' },
      'hh-1'
    )
  })

  it('passes targetUnits alongside targetLanguage when units differ', async () => {
    vi.mocked(parseRecipeData).mockResolvedValue(imperialParts)
    vi.mocked(createClient).mockResolvedValue(
      makeSupabase(mockUser, { preferred_language: 'sk', preferred_units: 'metric', translation_enabled: true }) as unknown as Awaited<ReturnType<typeof createClient>>
    )
    await collectEvents(await POST(req({ url: 'https://example.com/pasta' })))
    expect(vi.mocked(transformRecipe)).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Pasta' }),
      { targetLanguage: 'sk', targetUnits: 'metric' },
      'hh-1'
    )
  })

  it('calls transformRecipe with only targetUnits when recipe is already in preferred language', async () => {
    vi.mocked(parseRecipeData).mockResolvedValue(imperialParts)
    vi.mocked(createClient).mockResolvedValue(
      makeSupabase(mockUser, { preferred_language: 'en', preferred_units: 'metric', translation_enabled: true }) as unknown as Awaited<ReturnType<typeof createClient>>
    )
    vi.mocked(scrapeRecipe).mockResolvedValue({
      raw: rawScraped,
      detectedLanguage: 'en',
    } as Awaited<ReturnType<typeof scrapeRecipe>>)

    const res = await POST(req({ url: 'https://example.com/pasta' }))
    const events = await collectEvents(res)
    const steps = events.filter(e => e.type === 'step').map(e => (e as Extract<ImportEvent, { type: 'step' }>).key)

    expect(steps).not.toContain('translating')
    expect(vi.mocked(transformRecipe)).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Pasta' }),
      { targetUnits: 'metric' },
      'hh-1'
    )
  })

  it('uses translated content in done event', async () => {
    const transformedIngredients = [{ id: 'i2', quantity: 7, unit: 'oz', name: 'pasta', notes: '' }]
    vi.mocked(transformRecipe).mockResolvedValue({
      title: 'Translated Pasta',
      description: null,
      ingredients: transformedIngredients,
      steps: [],
      notes: null,
    })
    vi.mocked(createClient).mockResolvedValue(
      makeSupabase(mockUser, { preferred_language: 'sk', preferred_units: 'metric', translation_enabled: true }) as unknown as Awaited<ReturnType<typeof createClient>>
    )
    const res = await POST(req({ url: 'https://example.com/pasta' }))
    const done = getDoneEvent(await collectEvents(res))
    expect(done!.draft.title).toBe('Translated Pasta')
    expect(done!.draft.ingredients).toEqual(transformedIngredients)
  })

  it('includes translationError in done event when transformRecipe throws', async () => {
    vi.mocked(transformRecipe).mockRejectedValue(new Error('429 rate_limit'))
    vi.mocked(createClient).mockResolvedValue(
      makeSupabase(mockUser, { preferred_language: 'sk', preferred_units: 'metric', translation_enabled: true }) as unknown as Awaited<ReturnType<typeof createClient>>
    )
    const res = await POST(req({ url: 'https://example.com/pasta' }))
    const done = getDoneEvent(await collectEvents(res))
    expect(done!.draft.title).toBe('Pasta')  // untranslated
    expect(done!.translationError?.type).toBe('rate_limit')
  })
})

describe('POST /api/recipes/import — photos', () => {
  const photoRecipe = {
    title: 'Zemiaková polievka',
    description: 'Sýta polievka.',
    servings: 4,
    prepTimeMin: 15,
    cookTimeMin: null,
    language: 'sk',
    rawIngredients: ['600 g zemiakov'],
    rawSteps: ['Uvaríme.'],
  }

  function photoReq(files: File[], sourceUrl?: string) {
    const form = new FormData()
    for (const file of files) form.append('photos', file)
    if (sourceUrl !== undefined) form.append('source_url', sourceUrl)
    return new NextRequest('http://localhost/api/recipes/import', { method: 'POST', body: form })
  }

  const jpeg = () => new File([new Uint8Array([1, 2, 3])], 'shot.jpg', { type: 'image/jpeg' })

  beforeEach(() => {
    vi.stubEnv('RECIPE_IMPORT_USE_AI', 'true')
    vi.mocked(extractRecipeFromImages).mockResolvedValue(photoRecipe)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reads the photos and returns a draft with the given source link', async () => {
    const res = await POST(photoReq([jpeg(), jpeg()], 'https://gymbeam.sk/blog/polievka/'))
    const events = await collectEvents(res)

    const photos = vi.mocked(extractRecipeFromImages).mock.calls[0][0]
    expect(photos).toEqual([
      { mediaType: 'image/jpeg', data: 'AQID' },
      { mediaType: 'image/jpeg', data: 'AQID' },
    ])
    expect(vi.mocked(extractRecipeFromImages).mock.calls[0][1]).toBe('hh-1')
    expect(scrapeRecipe).not.toHaveBeenCalled()
    expect(parseRecipeData).toHaveBeenCalledWith(['600 g zemiakov'], ['Uvaríme.'], 'hh-1', expect.anything())

    const steps = events.filter(e => e.type === 'step').map(e => (e as Extract<ImportEvent, { type: 'step' }>).key)
    expect(steps).toEqual(['reading', 'parsing'])
    const done = getDoneEvent(events)
    expect(done?.draft).toMatchObject({
      title: 'Zemiaková polievka',
      source_url: 'https://gymbeam.sk/blog/polievka/',
      image_url: null,
      servings: 4,
      prep_time_min: 15,
      partial: false,
    })
  })

  it('drops a source link that is not http(s)', async () => {
    const res = await POST(photoReq([jpeg()], 'javascript:alert(1)'))
    const done = getDoneEvent(await collectEvents(res))
    expect(done?.draft.source_url).toBe('')
  })

  it('skips translation when the photos are already in the household language', async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase(mockUser, {
      preferred_language: 'sk', preferred_units: 'metric', translation_enabled: true,
    }) as unknown as Awaited<ReturnType<typeof createClient>>)

    await collectEvents(await POST(photoReq([jpeg()])))

    expect(transformRecipe).not.toHaveBeenCalled()
  })

  it('reports an error when no recipe is found in the photos', async () => {
    vi.mocked(extractRecipeFromImages).mockResolvedValue(null)
    const events = await collectEvents(await POST(photoReq([jpeg()])))
    expect(events.at(-1)).toMatchObject({ type: 'error' })
    expect(parseRecipeData).not.toHaveBeenCalled()
  })

  it('reports an error when reading the photos fails', async () => {
    vi.mocked(extractRecipeFromImages).mockRejectedValue(new Error('overloaded'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const events = await collectEvents(await POST(photoReq([jpeg()])))
    expect(events.at(-1)).toMatchObject({ type: 'error' })
  })

  it('returns 400 without photos', async () => {
    const res = await POST(photoReq([]))
    expect(res.status).toBe(400)
  })

  it('returns 400 for a file that is not a supported image', async () => {
    const res = await POST(photoReq([new File(['x'], 'a.pdf', { type: 'application/pdf' })]))
    expect(res.status).toBe(400)
    expect(extractRecipeFromImages).not.toHaveBeenCalled()
  })

  it('returns 400 for more photos than one import reads', async () => {
    const res = await POST(photoReq(Array.from({ length: 13 }, jpeg)))
    expect(res.status).toBe(400)
  })

  it('returns 400 when AI import is turned off', async () => {
    vi.stubEnv('RECIPE_IMPORT_USE_AI', 'false')
    const res = await POST(photoReq([jpeg()]))
    expect(res.status).toBe(400)
    expect(extractRecipeFromImages).not.toHaveBeenCalled()
  })
})
