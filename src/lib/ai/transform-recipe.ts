import Anthropic from '@anthropic-ai/sdk'
import type { Ingredient, Step } from '@/types/recipe'
import { createClient } from '@/lib/supabase/server'
import { logAiUsage } from './log-usage'
import { MODELS } from './models'
import { LANGUAGE_NAMES } from '@/lib/constants/languages'
import { normalizeUnit } from '@/lib/units/normalize-unit'

export interface RecipeContent {
  title: string
  description: string | null
  ingredients: Ingredient[]
  steps: Step[]
  notes: string | null
}

interface TransformOptions {
  targetLanguage?: string
  targetUnits?: 'metric' | 'imperial'
}

const client = new Anthropic()

export async function transformRecipe(
  content: RecipeContent,
  options: TransformOptions,
  householdId: string | undefined
): Promise<RecipeContent> {
  const { targetLanguage, targetUnits } = options

  // Short-circuit: nothing to do
  const needsTranslation = !!targetLanguage
  const needsUnitConversion = !!targetUnits
  if (!needsTranslation && !needsUnitConversion) {
    return content
  }

  const instructions: string[] = []
  if (needsTranslation) {
    const langName = LANGUAGE_NAMES[targetLanguage] ?? targetLanguage
    instructions.push(`Translate all text fields to ${langName}. Use natural, colloquial culinary language as a native ${langName} cook would say it — prefer commonly used loanwords and established culinary terms over literal translations, and never calque English compound nouns word-for-word. Also translate measurement unit abbreviations to their conventional equivalents in the target language, always as short forms and never spelled out (e.g. in Slovak: tsp→ČL, tbsp→PL, cup→šálka).`)
  }
  if (needsUnitConversion) {
    instructions.push(
      `Convert all quantities to ${targetUnits} units (e.g. ${
        targetUnits === 'imperial' ? 'oz, lb, fl oz, cups, pints' : 'g, kg, ml, l'
      }). Do not convert teaspoon/tablespoon measurements to volume units like ml — keep them as spoon measures, written as the short form of the target language (in Slovak: ČL for teaspoon, PL for tablespoon).`
    )
  }

  const prompt = `You are a recipe transformation assistant.

${instructions.join(' ')} Return the same JSON structure with ONLY the specified fields changed. Do not add or remove any fields. Leave these fields EXACTLY as-is: id fields, order fields, source_url, image_url, prep_time_min, cook_time_min, servings, tags, partial.

Recipe JSON:
${JSON.stringify(content, null, 2)}

Return ONLY valid JSON matching the exact same structure. No other text.`

  const response = await client.messages.create({
    model: MODELS.transformRecipe,
    max_tokens: 16000,
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: prompt }],
  })

  if (householdId) {
    void logAiUsage(await createClient(), householdId, 'recipe_transform', response.usage)
  }

  // Sonnet 5.5 thinks by default, so the reply can open with a thinking block.
  const textBlock = response.content.find((block) => block.type === 'text')
  const text = textBlock?.type === 'text' ? textBlock.text : ''
  const jsonMatch = text.match(/\{[\s\S]*\}/)
  if (!jsonMatch) {
    console.error('[transform-recipe] No JSON in AI response, returning original. Excerpt:', text.slice(0, 200))
    return content
  }

  let parsed: RecipeContent
  try {
    parsed = JSON.parse(jsonMatch[0]) as RecipeContent
  } catch (err) {
    console.error('[transform-recipe] Failed to parse AI JSON, returning original:', err, 'Excerpt:', text.slice(0, 200))
    return content
  }

  // Re-inject original ids/order that AI must not change (defensive)
  return {
    ...parsed,
    ingredients: (parsed.ingredients ?? content.ingredients).map((ing, i) => ({
      ...ing,
      id: content.ingredients[i]?.id ?? ing.id ?? crypto.randomUUID(),
      unit: normalizeUnit(ing.unit, targetLanguage),
    })),
    steps: (parsed.steps ?? content.steps).map((step, i) => ({
      ...step,
      id: content.steps[i]?.id ?? step.id ?? crypto.randomUUID(),
      order: content.steps[i]?.order ?? step.order ?? i + 1,
    })),
  }
}
