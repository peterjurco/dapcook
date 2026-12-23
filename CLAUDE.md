# Project Instructions

## Environments

| Branch | URL | Supabase project |
| --- | --- | --- |
| `main` | https://dapcook.vercel.app | `dapcook` |
| `staging` | https://dapcook-staging.vercel.app | `dapcook-staging` |

`staging` is permanent and downstream-only: it is `main` plus whatever is still
being tested, and it is **never merged back into `main`**. Anything pushed to
`main` is merged into `staging` automatically by `.github/workflows/sync-staging.yml`.

## Deployment

Two modes, decided by the size of the change:

- **Small change** — land it on `main`. It deploys to production and reaches
  staging on its own.
- **Big feature** — branch off `main`, merge the branch into `staging`, and test
  it on https://dapcook-staging.vercel.app. When it is approved, merge **the same
  branch** into `main`. Never merge `staging` into `main`.

After finishing any implementation, push so the deployment picks it up.

## Dependencies

- `package-lock.json` is committed and must stay in sync with `package.json` — CI runs `npm ci`, which fails otherwise.
  Change dependencies with `npm install <pkg>` / `npm uninstall <pkg>`, never by hand-editing `package.json` alone.
- **Dependabot** (`.github/dependabot.yml`) opens grouped minor/patch PRs every Monday against `main`. Merge them
  when CI (`.github/workflows/ci.yml`) and the Vercel preview are green.
- **Major upgrades of core frameworks and toolchain** — React, Next.js, TypeScript, Tailwind, ESLint, Node/`@types/node` — are
  big features: branch, test on staging, then merge the branch into `main`. The ESLint, TypeScript, Tailwind and `@types/node`
  majors are ignored in `dependabot.yml` until someone plans them — remove an ignore once it's done.
- **Other major upgrades** (libraries, SDKs, test tooling) don't need staging: merge them into `main` like minor/patch PRs once
  the release notes are read, any needed code changes are on the PR, and CI and the Vercel preview are green.
- Run `npm audit` before releases. A fix that needs a major bump follows the rules above, not `npm audit fix --force`.
- `overrides` in `package.json` forces `htmlparser2@^12` under linkedom (domutils/htmlparser2 deep-nesting DoS advisories),
  because `linkedom@0.18.15`, the latest, still asks for `^10.1.0`. Drop the override once linkedom asks for a fixed range.
  Scraped pages are parsed only with linkedom (`src/lib/scraper/dom.ts`); cheerio was removed because its parse5 7 /
  domutils 3 chain can't reach the patched releases.
- Server-side DOM packages (linkedom and its css-select/css-what/domhandler/htmlparser2 deps) must stay **bundled**, never
  in `serverExternalPackages`: several are ESM-only, and Vercel's runtime can't `require()` ESM from `node_modules`.
  `src/lib/scraper/readability.test.ts` checks this.

## Database migrations

Add SQL to `supabase/migrations`. Staging applies pending migrations by itself
once the change reaches that branch; **production is applied by hand** in the
Supabase SQL editor. Never edit `supabase/baseline.txt`.

## Local development

- **Dev login:** with `npm run dev` running, open http://localhost:3000/dev/login to sign in as
  `dev@dapcook.local` without Google. `.env.local` points at the **staging** Supabase project.
  - `?next=/shopping` — land on a specific page.
  - `?fresh=1` — detach the dev user from its household (and reset its language to English and its seen product tours) and
    open `/onboarding`, to walk through the wizard again. Old dev households stay in staging.
  - The route returns 404 unless `NODE_ENV === 'development'`.
  - `next dev` listens on all interfaces, so anyone on the LAN can hit `/dev/login` — run
    `npm run dev -- -H localhost` on untrusted networks.
- **AI eval tool:** http://localhost:3000/dev/evals (dev only) runs production prompts on saved inputs and
  records judged outputs in `evals/data/` — see `evals/README.md`. Its "Run" button makes paid calls.
- **No paid AI calls while testing:** do not trigger anything that calls the Anthropic API
  (AI recipe import, translation, shopping-list generation, "make smarter") unless the user
  explicitly asks. Tests must mock the SDK.
