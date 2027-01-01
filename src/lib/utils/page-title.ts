/** Applied by the root layout to every page that sets a plain string title. */
export const TITLE_TEMPLATE = '%s | dapcook'

/** The full tab title, for client code that has to set `document.title` itself. */
export function fullPageTitle(title: string): string {
  // A replacer function, so `$&` and friends in user text stay literal.
  return TITLE_TEMPLATE.replace('%s', () => title)
}
