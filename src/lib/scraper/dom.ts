import { parseHTML } from 'linkedom'

/**
 * Parses a scraped page with linkedom, the same parser Readability already uses.
 * The scraper used to parse pages a second time with cheerio, whose parse5 /
 * domutils chain cannot be moved to the patched releases of those packages.
 */
export function loadDocument(html: string): Document {
  return parseHTML(html).document as unknown as Document
}

/**
 * An attribute's value, matching its name in any case. linkedom keeps attribute
 * names as written, so <META PROPERTY="og:title"> on an old upper-case page would
 * be missed by getAttribute('property') or a [property=…] selector; HTML treats
 * attribute names case-insensitively, and cheerio did too.
 */
export function getAttr(el: Element | null | undefined, name: string): string | undefined {
  if (!el) return undefined
  const exact = el.getAttribute(name)
  if (exact !== null) return exact
  const wanted = name.toLowerCase()
  for (const attr of Array.from(el.attributes)) {
    if (attr.name.toLowerCase() === wanted) return attr.value
  }
  return undefined
}

/** Every <tag> element whose `attr` attribute is exactly `value`, with the attribute name matched in any case. */
export function elementsWithAttr(document: Document, tag: string, attr: string, value: string): Element[] {
  return Array.from(document.querySelectorAll(tag)).filter((el) => getAttr(el, attr) === value)
}

/** Collects the contents of every JSON-LD script tag on the page. */
export function collectJsonLd(document: Document): string[] {
  const jsonLdContents: string[] = []
  for (const el of elementsWithAttr(document, 'script', 'type', 'application/ld+json')) {
    const content = el.textContent
    if (content) jsonLdContents.push(content)
  }
  return jsonLdContents
}

/** The page's <html lang> attribute (BCP-47, e.g. "sk", "en-US"), falling back to xml:lang. */
export function pageLanguage(document: Document): string | undefined {
  const html = document.querySelector('html')
  return getAttr(html, 'lang') ?? getAttr(html, 'xml:lang')
}
