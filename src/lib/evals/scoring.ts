// Code checks for the extract-recipe eval: no AI, deterministic.
import type { ListScore } from './types'

const VULGAR_FRACTION = /[¼-¾⅐-⅞]/

/**
 * Words of a text, compared case-, whitespace- and punctuation-insensitively.
 * Fractions are unified: "½", "1/2" and "1⁄2" all become "1 2", and "1½" reads
 * as "1 ½" so it matches "1 1/2". "200g" reads as "200 g".
 */
export function matchWords(text: string): string[] {
  return text
    .replace(new RegExp(`(\\d)(${VULGAR_FRACTION.source})`, 'g'), '$1 $2')
    .normalize('NFKC')
    .toLowerCase()
    // Glued words and numbers ("200g", "Suroviny6") read as separate words.
    .replace(/(\p{L})(\p{N})/gu, '$1 $2')
    .replace(/(\p{N})(\p{L})/gu, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

/** Ingredients: the same lines in any order, each compared as a whole after normalising. */
export function scoreIngredients(expected: readonly string[], actual: readonly string[]): ListScore {
  const key = (line: string) => matchWords(line).join(' ')
  // How many output lines of each normalised form haven't been matched yet.
  const unmatched = new Map<string, number>()
  for (const line of actual) unmatched.set(key(line), (unmatched.get(key(line)) ?? 0) + 1)

  const missing = expected.filter((line) => {
    const count = unmatched.get(key(line)) ?? 0
    if (count === 0) return true
    unmatched.set(key(line), count - 1)
    return false
  })
  // Whatever is left over is extra; report it in the output's own wording.
  const extra = actual.filter((line) => {
    const count = unmatched.get(key(line)) ?? 0
    if (count === 0) return false
    unmatched.set(key(line), count - 1)
    return true
  })
  return { pass: missing.length === 0 && extra.length === 0, missing, extra }
}

/** Whether `words` occur, in order and next to each other, within `text`. */
function containsRun(text: readonly string[], words: readonly string[]): boolean {
  if (words.length === 0) return true
  return ` ${text.join(' ')} `.includes(` ${words.join(' ')} `)
}

/** Sentences of a step: split after . ! ? … and at line breaks. */
function sentences(step: string): string[] {
  return step.split(/(?<=[.!?…])\s+|\n+/).map((s) => s.trim()).filter((s) => matchWords(s).length > 0)
}

/**
 * Steps, nothing invented: every sentence of the model's steps must appear in
 * the text the model was given (ignoring case, whitespace and punctuation). How
 * the text is split into steps doesn't matter. Invented, reworded or translated
 * sentences are reported as `extra`.
 */
export function scoreStepFaithfulness(source: string, steps: readonly string[]): ListScore {
  const sourceWords = matchWords(source)
  const extra = steps.flatMap(sentences).filter((sentence) => !containsRun(sourceWords, matchWords(sentence)))
  return { pass: extra.length === 0, missing: [], extra }
}

/**
 * Steps, required content covered: each expected step must appear in the
 * model's steps (joined, so it may span a step boundary). Extra text the model
 * kept from the source, like tips or notes, is allowed: the expected steps list
 * only what must be there.
 */
export function scoreRequiredSteps(required: readonly string[], steps: readonly string[]): ListScore {
  const outputWords = matchWords(steps.join(' '))
  const missing = required.filter((step) => !containsRun(outputWords, matchWords(step)))
  return { pass: missing.length === 0, missing, extra: [] }
}
