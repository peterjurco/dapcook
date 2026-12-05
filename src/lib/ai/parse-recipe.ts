import Anthropic from '@anthropic-ai/sdk'
import type { Ingredient, Step, TagSuggestions } from '@/types/recipe'
import { createClient } from '@/lib/supabase/server'
import { logAiUsage } from './log-usage'
import { MODELS } from './models'
import { normalizeUnit } from '@/lib/units/normalize-unit'
import { sanitizeTagSuggestions, tagSuggestionRules, type TagPromptContext } from './suggest-tags'

const client = new Anthropic()

interface ParseResult {
  ingredients: Ingredient[]
  steps: Step[]
  /** Present only when `tagContext` was passed and the AI call succeeded. */
  suggestedTags?: TagSuggestions
}

export interface ParseTagContext extends TagPromptContext {
  title: string
}

// Fallback when AI is disabled: store raw strings without parsing
function rawFallback(rawIngredients: string[], rawSteps: string[]): ParseResult {
  return {
    ingredients: rawIngredients.map((raw) => ({
      id: crypto.randomUUID(),
      quantity: null,
      unit: '',
      name: raw.trim(),
      notes: '',
    })),
    steps: rawSteps.map((text, i) => ({
      id: crypto.randomUUID(),
      order: i + 1,
      text: text.trim(),
    })),
  }
}

export async function parseRecipeData(
  rawIngredients: string[],
  rawSteps: string[],
  householdId?: string,
  tagContext?: ParseTagContext
): Promise<ParseResult> {
  // Guard: skip Claude call unless explicitly enabled
  if (process.env.RECIPE_IMPORT_USE_AI !== 'true') {
    return rawFallback(rawIngredients, rawSteps)
  }

  if (rawIngredients.length === 0 && rawSteps.length === 0) {
    return { ingredients: [], steps: [] }
  }

  const tagSection = tagContext
    ? `

Also add a top-level "suggestedTags" field to the JSON object: {"existing": [...], "new": "..." or null}, suggesting tags for the recipe titled ${JSON.stringify(tagContext.title.slice(0, 200))}.
${tagSuggestionRules(tagContext)}`
    : ''

  const prompt = `Parse this recipe data into structured JSON.

Raw ingredients (one per line):
${rawIngredients.map((s, i) => `${i + 1}. ${s}`).join('\n')}

Raw steps (one per line):
${rawSteps.map((s, i) => `${i + 1}. ${s}`).join('\n')}

Return a JSON object with EXACTLY this structure, no other text:
{
  "ingredients": [
    {
      "quantity": 200,
      "unit": "g",
      "name": "chicken breast",
      "notes": "sliced"
    }
  ],
  "steps": [
    {
      "order": 1,
      "text": "Preheat the oven to 200°C."
    }
  ]
}

Rules:
- quantity: number (null if none — e.g. "salt to taste" → null)
- unit: string, empty string if no unit (e.g. "2 eggs" → quantity: 2, unit: "")
- units: use short forms only — never spell them out (e.g. "čajová lyžička" → "ČL", "polievková lyžica" → "PL", "teaspoon" → "tsp", "tablespoon" → "tbsp")
- name: the ingredient without quantity/unit/prep notes
- notes: preparation notes like "finely chopped", "to serve", "optional" (empty string if none)
- steps: clean up whitespace but preserve the full instruction text
- Handle mixed languages (Slovak, English, etc.) — do not translate, keep original language${tagSection}`

  let response: Anthropic.Message
  try {
    response = await client.messages.create({
      model: MODELS.parseRecipe,
      max_tokens: 4096,
      messages: [{ role: 'user', content: prompt }],
    })
  } catch (err) {
    // Unstructured lines beat no recipe: an import still reaches review, a paste still fills the form.
    console.error('[parse-recipe] Claude call failed, falling back to raw:', err)
    return rawFallback(rawIngredients, rawSteps)
  }

  if (householdId) {
    void logAiUsage(await createClient(), householdId, 'recipe_parse', response.usage)
  }

  const text = response.content[0].type === 'text' ? response.content[0].text : ''

  // Extract JSON from response (handles markdown code blocks too)
  const jsonMatch = text.match(/\{[\s\S]*\}/)
  if (!jsonMatch) {
    console.error('[parse-recipe] No JSON found in Claude response, falling back to raw')
    return rawFallback(rawIngredients, rawSteps)
  }

  try {
    const parsed = JSON.parse(jsonMatch[0]) as {
      ingredients: Array<{ quantity: number | null; unit: string; name: string; notes: string }>
      steps: Array<{ order: number; text: string }>
      suggestedTags?: unknown
    }

    return {
      ingredients: parsed.ingredients.map((ing) => ({
        id: crypto.randomUUID(),
        quantity: ing.quantity ?? null,
        unit: normalizeUnit(ing.unit),
        name: ing.name ?? '',
        notes: ing.notes ?? '',
      })),
      steps: parsed.steps.map((step, i) => ({
        id: crypto.randomUUID(),
        order: step.order ?? i + 1,
        text: step.text ?? '',
      })),
      ...(tagContext && { suggestedTags: sanitizeTagSuggestions(parsed.suggestedTags, tagContext.householdTags) }),
    }
  } catch (err) {
    console.error('[parse-recipe] Failed to parse Claude JSON response:', err)
    return rawFallback(rawIngredients, rawSteps)
  }
}
