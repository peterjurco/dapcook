import Anthropic from '@anthropic-ai/sdk'
import type { MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import { createClient } from '@/lib/supabase/server'
import { logAiUsage } from './log-usage'
import { MODELS } from './models'
import { parseJsonFromText } from './json-response'
import { toExtractedRecipe } from './extract-recipe'

const client = new Anthropic()

export const PHOTO_IMPORT_MODEL = MODELS.extractRecipeFromImages

/** Media types the Messages API accepts for image blocks. */
export const PHOTO_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const
export type PhotoMediaType = (typeof PHOTO_MEDIA_TYPES)[number]

export interface RecipePhoto {
  mediaType: PhotoMediaType
  /** Base64 image bytes, no data: prefix. */
  data: string
}

export interface ExtractedPhotoRecipe {
  title: string
  description: string
  servings: number | null
  prepTimeMin: number | null
  cookTimeMin: number | null
  /** ISO 639-1 code of the recipe text, e.g. "sk". */
  language: string | null
  rawIngredients: string[]
  rawSteps: string[]
}

const nullableInt = { type: ['integer', 'null'] }

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'description', 'servings', 'prep_time_min', 'cook_time_min', 'language', 'rawIngredients', 'rawSteps'],
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    servings: nullableInt,
    prep_time_min: nullableInt,
    cook_time_min: nullableInt,
    language: { type: ['string', 'null'] },
    rawIngredients: { type: 'array', items: { type: 'string' } },
    rawSteps: { type: 'array', items: { type: 'string' } },
  },
}

const PROMPT = `The images are screenshots or photos of one cooking recipe — possibly several screenshots of the same page in order, or photos of a cookbook page. Transcribe the recipe.

- title: the recipe's name as written; empty string if none is visible.
- description: the short intro or summary, at most 2 sentences, copied from the text; empty string if none.
- servings, prep_time_min, cook_time_min: numbers only when the images state them (convert hours to minutes); otherwise null.
- language: the ISO 639-1 code of the recipe text, e.g. "sk" or "en".
- rawIngredients: one element per ingredient line, copied verbatim — keep quantities and units as written, do not translate. Include group headings' ingredients but not the headings themselves.
- rawSteps: one element per instruction step, copied verbatim, in order. Do not merge or split steps; join a step that continues across two images.
- When screenshots overlap, include each ingredient and step only once.
- Ignore everything that is not the recipe: ads, product recommendations, comments, navigation, nutrition tables.
- If the images contain no recipe, return empty arrays.`

/** The exact request sent to Claude for a set of recipe photos. */
export function buildPhotoExtractRequest(photos: RecipePhoto[]): MessageCreateParamsNonStreaming {
  return {
    model: PHOTO_IMPORT_MODEL,
    max_tokens: 16000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
    // On a safety decline, the API re-runs the request on a fallback model it picks.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    messages: [
      {
        role: 'user',
        content: [
          ...photos.map((photo) => ({
            type: 'image' as const,
            source: { type: 'base64' as const, media_type: photo.mediaType, data: photo.data },
          })),
          { type: 'text' as const, text: PROMPT },
        ],
      },
    ],
  }
}

function toNullableInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : null
}

/** Normalises the model's JSON; null means neither ingredients nor steps were found. */
export function toPhotoRecipe(value: unknown): ExtractedPhotoRecipe | null {
  const content = toExtractedRecipe(value)
  if (!content) return null

  const obj = value as Record<string, unknown>
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const language = text(obj.language).toLowerCase()

  return {
    title: text(obj.title),
    description: text(obj.description),
    servings: toNullableInt(obj.servings),
    prepTimeMin: toNullableInt(obj.prep_time_min),
    cookTimeMin: toNullableInt(obj.cook_time_min),
    language: /^[a-z]{2}$/.test(language) ? language : null,
    ...content,
  }
}

/**
 * Reads a recipe out of screenshots or photos with Claude's vision. Returns null when
 * AI import is disabled, the model declines, or the photos hold no recipe; API errors throw.
 */
export async function extractRecipeFromImages(
  photos: RecipePhoto[],
  householdId?: string
): Promise<ExtractedPhotoRecipe | null> {
  if (process.env.RECIPE_IMPORT_USE_AI !== 'true') return null

  const response = await client.beta.messages.create(buildPhotoExtractRequest(photos))

  if (householdId) {
    void logAiUsage(await createClient(), householdId, 'recipe_photo_extract', response.usage)
  }

  if (response.stop_reason === 'refusal') {
    console.error('[extract-recipe-from-images] Model declined:', response.stop_details)
    return null
  }

  const text = response.content.map((block) => (block.type === 'text' ? block.text : '')).join('')
  const parsed = parseJsonFromText(text)
  if (!parsed.ok) {
    console.error(`[extract-recipe-from-images] ${parsed.error} (stop_reason: ${response.stop_reason})`)
    return null
  }

  return toPhotoRecipe(parsed.value)
}
