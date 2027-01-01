import { test, expect, createRecipe } from './support/fixtures'

test.describe('Page titles', () => {
  test('the tab names the page you are on', async ({ page, user }) => {
    const recipe = await createRecipe(user, { title: 'Mojito', tags: ['drink'] })

    for (const [path, title] of [
      ['/recipes', 'Recipes | dapcook'],
      [`/recipes/${recipe.id}`, 'Mojito | dapcook'],
      [`/recipes/${recipe.id}/edit`, 'Edit recipe: Mojito | dapcook'],
      ['/recipes/new', 'New recipe | dapcook'],
      ['/recipes/import', 'Import recipe | dapcook'],
      ['/planner', 'Planner | dapcook'],
      ['/shopping', 'Shopping | dapcook'],
      ['/shopping/generate', 'Generate shopping list | dapcook'],
      ['/settings', 'Settings | dapcook'],
    ]) {
      await page.goto(path)
      await expect(page).toHaveTitle(title)
    }
  })

  test('the recipe list title follows the filters, also when coming back to it', async ({ page, user }) => {
    await createRecipe(user, { title: 'Mojito', tags: ['drink'] })
    const filtered = 'drink · Recipes | dapcook'

    await page.goto('/recipes?tag=drink')
    await expect(page).toHaveTitle(filtered)

    await page.goto('/recipes')
    await expect(page).toHaveTitle('Recipes | dapcook')
    await page.getByRole('button', { name: 'drink', exact: true }).click()
    await expect(page).toHaveTitle(filtered)
    await expect(page).toHaveURL(/\/recipes\?tag=drink$/)

    await page.getByText('Mojito').click()
    await expect(page).toHaveTitle('Mojito | dapcook')
    await page.goBack()
    await expect(page.getByRole('button', { name: 'drink', exact: true })).toBeVisible()
    // Not just in passing: late-arriving page metadata must not overwrite it.
    await page.waitForTimeout(1000)
    expect(await page.title()).toBe(filtered)

    await page.getByRole('link', { name: 'Planner' }).first().click()
    await expect(page).toHaveTitle('Planner | dapcook')
    await page.getByRole('link', { name: 'Recipes', exact: true }).first().click()
    await expect(page).toHaveURL(/\/recipes$/)
    await page.waitForTimeout(1000)
    expect(await page.title()).toBe('Recipes | dapcook')
  })
})
