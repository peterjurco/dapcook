// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { collectJsonLd, loadDocument, pageLanguage } from './dom'
import { parseMetaFallback } from './meta'

// These pin the behaviour the scraper had on cheerio, which it no longer uses.
describe('scraper DOM helpers', () => {
  it('keeps JSON-LD script contents raw, without decoding entities', () => {
    const doc = loadDocument(
      '<html><head><script type="application/ld+json">{"name":"A &amp; B","x":"</p>"}</script></head></html>'
    )
    expect(collectJsonLd(doc)).toEqual(['{"name":"A &amp; B","x":"</p>"}'])
  })

  it('collects every JSON-LD block, skipping empty ones, wherever they are', () => {
    const doc = loadDocument(
      '<html><head><script type="application/ld+json">{"a":1}</script></head>' +
        '<body><script type="application/ld+json"></script><script type="application/ld+json">[{"b":2}]</script>' +
        '<script type="text/javascript">var c = 3</script></body></html>'
    )
    expect(collectJsonLd(doc)).toEqual(['{"a":1}', '[{"b":2}]'])
  })

  it('keeps a CDATA-wrapped JSON-LD block as written', () => {
    const doc = loadDocument('<script type="application/ld+json">//<![CDATA[\n{"a":1}\n//]]></script>')
    expect(collectJsonLd(doc)).toEqual(['//<![CDATA[\n{"a":1}\n//]]>'])
  })

  it('reads the page language from lang, then xml:lang', () => {
    expect(pageLanguage(loadDocument('<html lang="sk"><body></body></html>'))).toBe('sk')
    expect(pageLanguage(loadDocument('<html xml:lang="en-GB"><body></body></html>'))).toBe('en-GB')
    expect(pageLanguage(loadDocument('<html><body></body></html>'))).toBeUndefined()
  })

  it('matches attribute names in any case, as HTML does', () => {
    const doc = loadDocument(
      '<HTML LANG="DE"><HEAD><TITLE>Old</TITLE><META PROPERTY="og:title" CONTENT="Upper">' +
        '<SCRIPT TYPE="application/ld+json">{"u":1}</SCRIPT></HEAD></HTML>'
    )
    expect(pageLanguage(doc)).toBe('DE')
    expect(collectJsonLd(doc)).toEqual(['{"u":1}'])
    expect(parseMetaFallback(doc, 'https://example.com').title).toBe('Upper')
  })

  it('decodes entities in meta content and the title', () => {
    const doc = loadDocument(
      '<html><head><title>Bábovka &amp; čaj</title><meta name="description" content="Desc &lt;b&gt;"></head></html>'
    )
    const meta = parseMetaFallback(doc, 'https://example.com')
    expect(meta.title).toBe('Bábovka & čaj')
    expect(meta.description).toBe('Desc <b>')
  })

  it('copes with broken markup and pages without <html>', () => {
    const broken = loadDocument(
      '<html lang=fr><head><title>Unclosed<meta property="og:image" content="x.png"><body><p>text'
    )
    expect(pageLanguage(broken)).toBe('fr')
    const bare = loadDocument('<title>T</title><meta name="og:image" content="/i.jpg"><script type="application/ld+json">{"a":1}</script>')
    expect(parseMetaFallback(bare, 'https://example.com').image_url).toBe('/i.jpg')
    expect(collectJsonLd(bare)).toEqual(['{"a":1}'])
  })
})
