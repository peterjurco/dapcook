import type { RecipeDraft } from '@/types/recipe'
import { elementsWithAttr, getAttr } from './dom'

export function parseMetaFallback(
  document: Document,
  sourceUrl: string
): Omit<RecipeDraft, 'ingredients' | 'steps'> & { rawIngredients: string[]; rawSteps: string[] } {
  const metaContent = (attr: string, value: string) => getAttr(elementsWithAttr(document, 'meta', attr, value)[0], 'content')
  const og = (name: string) =>
    metaContent('property', `og:${name}`) ??
    metaContent('name', `og:${name}`) ??
    null

  const title =
    og('title') ??
    (document.querySelector('title')?.textContent ?? '').trim() ??
    'Untitled Recipe'

  const description = og('description') ?? metaContent('name', 'description') ?? ''
  const image_url = og('image') ?? null

  return {
    title,
    description,
    source_url: sourceUrl,
    image_url,
    prep_time_min: null,
    cook_time_min: null,
    servings: null,
    tags: [],
    rawIngredients: [],
    rawSteps: [],
    partial: true,
    partial_reason: 'No recipe data found — only title and image could be extracted. Please fill in the details manually.',
  }
}
