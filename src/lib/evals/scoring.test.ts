import { describe, it, expect } from 'vitest'
import { matchWords, scoreIngredients, scoreRequiredSteps, scoreStepFaithfulness } from './scoring'

describe('matchWords', () => {
  it('ignores case, whitespace and punctuation, and unifies fractions', () => {
    expect(matchWords('  ¾ Cup  flour, sifted. ')).toEqual(matchWords('3/4 cup flour sifted'))
    expect(matchWords('1½ cups rice')).toEqual(matchWords('1 1/2 cups rice'))
    expect(matchWords('1⁄2 tsp salt')).toEqual(matchWords('½ tsp salt'))
  })

  it('reads glued words and numbers as separate words', () => {
    expect(matchWords('Suroviny6 jabĺk200g múky')).toEqual(['suroviny', '6', 'jabĺk', '200', 'g', 'múky'])
  })

  it('keeps different numbers apart', () => {
    expect(matchWords('12 eggs')).not.toEqual(matchWords('1/2 eggs'))
  })
})

describe('scoreIngredients', () => {
  it('passes the same lines in any order, ignoring case, spacing, punctuation and fraction style', () => {
    expect(scoreIngredients(['200 g flour', '½ tsp salt', 'Salt, to taste'], ['salt to taste', '1/2 tsp salt', '200g flour'.replace('g', ' g')]))
      .toEqual({ pass: true, missing: [], extra: [] })
  })

  it('reports missing and extra lines, in their own wording', () => {
    expect(scoreIngredients(['2 eggs', '1 cup milk'], ['2 Eggs', '1 cup water']))
      .toEqual({ pass: false, missing: ['1 cup milk'], extra: ['1 cup water'] })
  })

  it('counts duplicates: a line expected once but output twice is extra', () => {
    const result = scoreIngredients(['salt'], ['Salt', 'salt.'])
    expect(result).toMatchObject({ pass: false, missing: [] })
    expect(result.extra).toHaveLength(1)
  })

  it('does not accept a partial line', () => {
    expect(scoreIngredients(['200 g flour, sifted'], ['200 g flour']).pass).toBe(false)
  })
})

const SOURCE = `Grandma's pancakes
Tip: use cold milk for fluffier pancakes.
Postup
Whisk the eggs with the milk and flour until smooth. Let the batter rest for 10 minutes.
Heat a pan over medium heat, add butter and fry the pancakes for 2 minutes per side.
Serve warm with jam.`

describe('scoreStepFaithfulness', () => {
  it('passes steps copied from the source however they are split, tips included', () => {
    expect(scoreStepFaithfulness(SOURCE, [
      'Whisk the eggs with the milk and flour until smooth.',
      'Let the batter rest for 10 minutes. Heat a pan over medium heat, add butter and fry the pancakes for 2 minutes per side.',
      'Tip: use cold milk for fluffier pancakes.',
    ])).toEqual({ pass: true, missing: [], extra: [] })
  })

  it('ignores case, whitespace and punctuation differences', () => {
    expect(scoreStepFaithfulness(SOURCE, ['whisk the eggs with the milk, and flour until smooth']).pass).toBe(true)
  })

  it('reports invented, reworded or translated sentences', () => {
    const result = scoreStepFaithfulness(SOURCE, [
      'Whisk the eggs with the milk and flour until smooth. Rest the batter for ten minutes.',
      'Sprinkle with sugar.',
    ])
    expect(result).toEqual({ pass: false, missing: [], extra: ['Rest the batter for ten minutes.', 'Sprinkle with sugar.'] })
  })
})

describe('scoreRequiredSteps', () => {
  const required = [
    'Whisk the eggs with the milk and flour until smooth. Let the batter rest for 10 minutes.',
    'Heat a pan over medium heat, add butter and fry the pancakes for 2 minutes per side.',
  ]

  it('passes when each required step is in the output, split differently and with extra source text', () => {
    expect(scoreRequiredSteps(required, [
      'Whisk the eggs with the milk and flour until smooth.',
      'Let the batter rest for 10 minutes.',
      'Heat a pan over medium heat, add butter and fry the pancakes for 2 minutes per side.',
      'Serve warm with jam.',
    ])).toEqual({ pass: true, missing: [], extra: [] })
  })

  it('reports required steps that are missing or changed', () => {
    const result = scoreRequiredSteps(required, [
      'Whisk the eggs with the milk and flour until smooth. Let the batter rest for 15 minutes.',
    ])
    expect(result.pass).toBe(false)
    expect(result.missing).toEqual(required)
  })
})
