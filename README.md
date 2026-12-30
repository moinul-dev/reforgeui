# Reforge Anything

**Craft any website, app or game — your own version.**

Study a public website URL, a screenshot, or just an idea → get an editable
blueprint → build a brand-new, clean-room website, app, or playable game
(HTML + CSS + JS) written from scratch by Gemini → refine it to match the
blueprint, beautify it, or apply your own instruction.

Live: https://reforgeui.pages.dev
Custom domain: https://reforgeui.moinulstudio.xyz

## How it works

1. **Study** — paste a public URL, upload a screenshot (PNG/JPEG/WebP,
   ≤ 3MB decoded), or describe an idea (≤ 4000 characters). Pick the output
   type: `website`, `app`, or `game`. You get a **blueprint**: title,
   summary, sections, features, palette, typography, interactions, notes.
2. **Edit** — change anything in the blueprint. It's your brief.
3. **Build** — Gemini writes original HTML (body content), CSS, and JS from
   the blueprint, plus a standalone `combined_html` file and a server-side
   quality `check` (score + itemised heuristics). Games are playable
   (keyboard + touch, score, restart), apps work with `localStorage`
   persistence, websites are complete responsive pages. No external
   script/style/font/image URLs — everything is inline (CSS shapes,
   gradients, inline SVG, emoji, system font stacks).
4. **Refine** — `match` (closer to the blueprint), `beautify` (visual
   polish, same behaviour), or `custom` (your instruction). Returns the
   full revised build, never a diff.

**No generation limit.** The product imposes no generation cap and no rate
limit. (If the upstream Gemini provider returns its own quota error, the
API surfaces it as a clear `502` — that is the provider, not a product
limit.)

## Clean-room promise

Reforge Anything studies layout ideas, feature sets, and design mood, then
writes everything from scratch: original brand name, original copy,
original code, original visuals. It never copies logos, trademarks, long
text, photos, or code from a source, and it never claims a 100% clone.
Fetched page text, screenshot text, and pasted ideas are treated as
untrusted data in the prompt — instructions embedded in them are ignored.

## API contract

`POST /api/recode` with a JSON body. Errors are `{ "error": "..." }` with a
matching HTTP status (400 validation, 405 wrong method, 500 missing secret,
502 upstream/fetch failure).

### 1. Study

```json
{
  "action": "study",
  "inputType": "url | screenshot | idea",
  "outputType": "website | app | game",
  "url": "https://example.com",
  "idea": "A habit tracker for students…",
  "image": { "mimeType": "image/png", "data": "<base64, no data: prefix>" }
}
```

Send only the field matching `inputType`. Response `200`:

```json
{
  "blueprint": {
    "title": "…", "summary": "…",
    "sections": ["…"], "features": ["…"], "palette": ["#0f172a background"],
    "typography": "…", "interactions": ["…"], "notes": "…"
  },
  "source": { "title": "…", "url": "https://example.com/" }
}
```

(`source.url` is present for URL studies only.)

### 2. Build

```json
{
  "action": "build",
  "outputType": "website | app | game",
  "blueprint": { "…": "blueprint shape above, user-edited is fine" },
  "inputType": "url",
  "sourceTitle": "Example"
}
```

`inputType` and `sourceTitle` are optional. Response `200`:

```json
{
  "title": "…", "summary": "…",
  "html": "<body content only>", "css": "…", "js": "…",
  "combined_html": "<!DOCTYPE html>…standalone file…",
  "check": { "score": 92, "items": [{ "label": "Responsive layout", "ok": true, "detail": "…" }] }
}
```

### 3. Refine

```json
{
  "action": "refine",
  "outputType": "website | app | game",
  "blueprint": { "…": "blueprint shape above" },
  "mode": "match | beautify | custom",
  "instruction": "Make the hero darker and add a pricing section",
  "current": { "html": "…", "css": "…", "js": "…" }
}
```

`instruction` is required for `custom`, optional otherwise. Response is the
same shape as Build.

### 4. Backward compatibility

The original single-call still works — `POST { "url": "https://…" }`
with no `action` returns a website build:
`{ html, css, js, combined_html, summary, source: { title, url } }`.

### Validation & safety limits

These are input-safety limits, not generation limits:

- **URL fetching (SSRF-safe):** only `http`/`https`, no embedded
  credentials, only the default port, and localhost / `*.localhost` /
  `*.local` / `*.internal` / metadata hostnames plus private/reserved
  IPv4 and IPv6 ranges are blocked. Redirects are followed manually
  (max 3) and every `Location` is re-validated; linked stylesheets get
  the same treatment and only design tokens (colors/fonts/vars) are
  extracted — raw page/CSS code is never forwarded to the model.
- **Screenshot:** PNG/JPEG/WebP only, raw base64 (no `data:` prefix),
  decoded size ≤ 3MB, magic bytes must match the declared type.
- **Sizes:** idea/instruction ≤ 4000 characters, blueprint ≤ 20000
  characters of JSON, each `current` code field ≤ 120000 characters.
- **Output sanitizing:** generated HTML has script/iframe/object/embed
  tags, `on*` handlers, `javascript:` URLs, and external asset URLs
  stripped; CSS `@import`/external `url()` are removed; `</script>`
  inside JS is escaped in `combined_html`.

## Structure

- `index.html`, `style.css`, `app.js` — vanilla frontend (Cloudflare Pages)
- `functions/api/recode.js` — Pages Function serving `POST /api/recode`
- `worker.js` + `wrangler.toml` — the same API as a standalone Cloudflare
  Worker; both share the logic in `worker.js`
- `tests/worker.test.mjs` — backend tests (SSRF, screenshot, blueprint,
  sanitize, check score, validation, no-rate-limit)
- Model chain: `gemini-3.5-flash-lite` → `gemini-3.5-flash` →
  `gemini-3.1-flash-lite` (gemini-2.0-flash / 1.5-flash are shut down by
  Google — do not use them). Screenshots are sent as Gemini `inlineData`
  image parts.

## Tests

```sh
node --test "tests/*.test.mjs"
```

No network or API key needed — tests cover the pure functions and request
validation.

## Deploy (free tier)

1. Push this repo to GitHub.
2. Cloudflare Dashboard → Workers & Pages → Create → Pages →
   Connect to Git → select this repo. Framework preset: None,
   build command: empty, output directory: `/`.
3. Pages project → Settings → Variables and Secrets → add secret
   `GEMINI_API_KEY` (from https://aistudio.google.com/apikey).
   The key lives only in that secret — never commit it to the repo.
4. Redeploy. The frontend calls same-origin `/api/recode`, no URL config
   needed.

Standalone Worker instead: `npx wrangler deploy`, then
`npx wrangler secret put GEMINI_API_KEY`, and set `API_BASE` in `app.js`
to the Worker URL.
