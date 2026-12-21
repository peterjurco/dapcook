// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { collapseWhitespace, extractArticleContent, htmlToText } from './readability'

const require = createRequire(import.meta.url)

const URL = 'https://example.com/grandmas-apple-pie'

const ARTICLE_HTML = `
<!DOCTYPE html>
<html lang="en">
<head><title>Grandma's Apple Pie</title></head>
<body>
<nav><a href="/">Home</a><a href="/about">About</a></nav>
<article>
<h1>Grandma's Apple Pie</h1>
<p>This is my grandmother's classic apple pie recipe, passed down for three generations in our family. It strikes the perfect balance of sweet and tart, with a flaky, buttery crust that never fails to impress guests at every holiday gathering we host.</p>
<h2>Ingredients</h2>
<ul>
<li>6 cups thinly sliced apples</li>
<li>3/4 cup white sugar</li>
<li>2 tablespoons all-purpose flour</li>
<li>1 teaspoon ground cinnamon</li>
<li>1/4 teaspoon ground nutmeg</li>
<li>1 recipe pastry for a 9 inch double crust pie</li>
</ul>
<h2>Instructions</h2>
<ol>
<li>Preheat oven to 425 degrees F (220 degrees C).</li>
<li>In a large bowl, combine apples, sugar, flour, cinnamon and nutmeg, and toss gently to coat evenly.</li>
<li>Line a 9 inch pie pan with the bottom crust, then fill with the apple mixture.</li>
<li>Cover with the top crust, seal the edges, and cut a few slits for steam to escape.</li>
<li>Bake for 45 minutes, or until the crust is golden brown and the filling is bubbly.</li>
</ol>
</article>
<footer>Copyright 2024 Grandma's Kitchen Blog</footer>
</body>
</html>
`

const NON_ARTICLE_HTML = `
<!DOCTYPE html>
<html><head><title>Category Page</title></head>
<body><nav><a href="/">Home</a></nav><footer>Copyright 2024</footer></body></html>
`

// Readability recognizes both of these as article candidates and returns non-null
// for both (verified: extracted textContent is 74 and 234 chars respectively) — the
// CHAR_THRESHOLD floor check inside extractArticleContent is what rejects the short one.
const SHORT_ARTICLE_HTML = `
<!DOCTYPE html>
<html><head><title>Quick Soup</title></head>
<body>
<nav><a href="/">Home</a></nav>
<article>
<h1>Quick Soup</h1>
<p>A quick weeknight soup with just five ingredients and ten minutes of prep.</p>
</article>
<footer>Copyright 2024</footer>
</body></html>
`

const LONG_ARTICLE_HTML = `
<!DOCTYPE html>
<html><head><title>Quick Soup</title></head>
<body>
<nav><a href="/">Home</a></nav>
<article>
<h1>Quick Soup</h1>
<p>A quick weeknight soup with just five ingredients and ten minutes of prep. It comes together in one pot, uses pantry staples you already have, and reheats beautifully for lunch the next day without losing any of its flavor or texture.</p>
</article>
<footer>Copyright 2024</footer>
</body></html>
`



describe('extractArticleContent', () => {
  it('extracts title and text content from a blog article', () => {
    const result = extractArticleContent(ARTICLE_HTML, URL)
    expect(result).not.toBeNull()
    expect(result!.title).toContain('Apple Pie')
    expect(result!.textContent).toContain('6 cups thinly sliced apples')
    expect(result!.textContent).toContain('Preheat oven to 425 degrees F')
  })

  it('collapses indentation whitespace but keeps one line per list item', () => {
    const html = ARTICLE_HTML.replace(/<li>/g, '\n\t\t\t\t\t\t\t\t<li>          ')
    const text = extractArticleContent(html, URL)!.textContent
    expect(text).not.toMatch(/[ \t]{2,}|\n\s*\n/)
    expect(text).toContain('\n6 cups thinly sliced apples\n3/4 cup white sugar\n')
  })

  it('returns null when the page has no identifiable article content', () => {
    const result = extractArticleContent(NON_ARTICLE_HTML, URL)
    expect(result).toBeNull()
  })

  it('returns null when extracted content is clearly under CHAR_THRESHOLD', () => {
    const result = extractArticleContent(SHORT_ARTICLE_HTML, URL)
    expect(result).toBeNull()
  })

  it('returns non-null when extracted content is clearly over CHAR_THRESHOLD', () => {
    const result = extractArticleContent(LONG_ARTICLE_HTML, URL)
    expect(result).not.toBeNull()
    expect(result!.textContent.length).toBeGreaterThan(200)
  })
})

describe('htmlToText', () => {
  it('puts list items written without whitespace on their own lines', () => {
    const text = collapseWhitespace(htmlToText(
      '<p>For Risotto:</p><ul><li>2 tablespoons olive oil</li><li>7 cups vegetable broth</li><li>¾ cup diced shallots</li></ul>'
    ))
    expect(text).toBe('For Risotto:\n2 tablespoons olive oil\n7 cups vegetable broth\n¾ cup diced shallots')
  })

  it('keeps a table row on one line and breaks between rows and at <br>', () => {
    const text = collapseWhitespace(htmlToText(
      '<table><tr><td>800 g</td><td>panenka bravčová</td></tr><tr><td>4</td><td>strúčiky cesnaku</td></tr></table>' +
      '<p>Rúru predhrejeme.<br>Pečieme 45 minút.</p>'
    ))
    expect(text).toBe('800 g panenka bravčová\n4 strúčiky cesnaku\nRúru predhrejeme.\nPečieme 45 minút.')
  })

  it('does not split inline elements inside a line', () => {
    expect(collapseWhitespace(htmlToText('<li>1 PL <a href="/olej">olivového oleja</a> a <strong>soľ</strong></li>')))
      .toBe('1 PL olivového oleja a soľ')
  })
})

describe('collapseWhitespace', () => {
  it('turns runs of spaces, tabs and blank lines into single separators', () => {
    expect(collapseWhitespace('  \n\t\tSuroviny \r\n\n\n   200 g   múky\u00a0\n\t \n Postup  '))
      .toBe('Suroviny\n200 g múky\nPostup')
  })
})

describe('extractArticleContent dependencies — Vercel compatibility', () => {
  // Vercel's Node.js function runtime passes --no-experimental-require-module, so a
  // package that is loaded from node_modules at runtime (a "server external") crashes
  // if anything in its chain is ESM-only and reached through require(). That is what
  // broke jsdom: it is on Next's built-in serverExternalPackages list. linkedom and
  // cheerio — and their ESM-only css-select / css-what / domhandler deps — are safe
  // because Next bundles them into the route chunk instead. Keep it that way.
  const DOM_PACKAGES = [
    'linkedom',
    'cheerio',
    'cheerio-select',
    'css-select',
    'css-what',
    'domhandler',
    'domutils',
    'htmlparser2',
    '@mozilla/readability',
  ]

  it("none of the scraper's DOM packages is on Next's default server-externals list", () => {
    const listPath = path.join(path.dirname(require.resolve('next/package.json')), 'dist/lib/server-external-packages.jsonc')
    // JSONC with comments and a trailing comma: pull out the quoted entries.
    const defaults = readFileSync(listPath, 'utf-8')
      .split('\n')
      .map((line) => line.trim().match(/^"([^"]+)",?$/)?.[1])
      .filter((p): p is string => Boolean(p))
    expect(defaults).toContain('jsdom') // sanity check that the list was parsed
    expect(defaults.filter((p) => DOM_PACKAGES.includes(p))).toEqual([])
  })

  it('next.config does not externalize them either', () => {
    const config = readFileSync(path.join(process.cwd(), 'next.config.mjs'), 'utf-8')
    const externals = config.match(/serverExternalPackages\s*:\s*\[([^\]]*)\]/)?.[1] ?? ''
    expect(DOM_PACKAGES.filter((p) => externals.includes(`'${p}'`) || externals.includes(`"${p}"`))).toEqual([])
  })
})
