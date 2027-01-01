import type { ListFilterState } from './filter-url'

/**
 * The recipe list's page title. Names what the user filtered by, most specific
 * first, so it survives a narrow browser tab: "drink, vegan · Recipes".
 */
export function recipeListTitle(
  base: string,
  { tags, search, ingredient }: Pick<ListFilterState, 'tags' | 'search' | 'ingredient'>
): string {
  const filters = [...(tags ?? []), search.trim(), ingredient.trim()].filter(Boolean)
  return filters.length > 0 ? `${filters.join(', ')} · ${base}` : base
}
