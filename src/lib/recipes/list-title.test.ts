import { describe, expect, it } from 'vitest'
import { recipeListTitle } from './list-title'

describe('recipeListTitle', () => {
  it('is just the page name without filters', () => {
    expect(recipeListTitle('Recipes', { tags: null, search: ' ', ingredient: '' })).toBe('Recipes')
    expect(recipeListTitle('Recipes', { tags: [], search: '', ingredient: '' })).toBe('Recipes')
  })

  it('puts the selected tags, search and ingredient first', () => {
    expect(recipeListTitle('Recipes', { tags: ['drink', 'vegan'], search: 'sour ', ingredient: 'lime' })).toBe(
      'drink, vegan, sour, lime · Recipes'
    )
  })
})
