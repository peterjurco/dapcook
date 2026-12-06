/**
 * Every Claude model the app calls. Keep model IDs here and nowhere else:
 * `.github/workflows/model-deprecations.yml` checks this list against
 * Anthropic's deprecations page every week and fails when one is deprecated.
 */
export const MODELS = {
  /** Recipe translation and unit conversion. */
  transformRecipe: 'claude-sonnet-5-5',
  /** AI recipe import from a page. */
  extractRecipe: 'claude-haiku-4-5-20251001',
  /** Recipe import from screenshots or photos (vision). */
  extractRecipeFromImages: 'claude-opus-5-5',
  /** Recipe import from pasted text. */
  parseRecipe: 'claude-haiku-4-5-20251001',
  suggestTags: 'claude-haiku-4-5-20251001',
  /** Default; production can override it with SHOPPING_AI_MODEL. */
  shoppingList: 'claude-haiku-4-5-20251001',
  /** Dev eval tool: the judge, and the models it offers to run prompts on. */
  evalJudge: 'claude-sonnet-5-5',
  evalCandidates: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
} as const

/** The distinct model IDs above, for the deprecation check. */
export function allModelIds(): string[] {
  return [...new Set(Object.values(MODELS).flat())].sort()
}
