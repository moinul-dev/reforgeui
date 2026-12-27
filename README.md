# ReforgeUI

Paste any public website URL → get brand-new, clean, responsive HTML & CSS
written from scratch by Gemini (layout/design analysis, not a raw copy).

## Structure
- `index.html`, `style.css`, `app.js` — vanilla frontend (Cloudflare Pages)
- `functions/api/recode.js` — Pages Function serving `POST /api/recode`
- `worker.js` + `wrangler.toml` — same API as a standalone Cloudflare Worker
- Both share the logic in `worker.js`; model chain:
  `gemini-3.5-flash-lite` → `gemini-3.5-flash` → `gemini-3.1-flash-lite`
  (gemini-2.0-flash / 1.5-flash are shut down by Google — do not use them)

## Deploy (free tier)
1. Push this repo to GitHub.
2. Cloudflare Dashboard → Workers & Pages → Create → Pages →
   Connect to Git → select this repo. Framework preset: None,
   build command: empty, output directory: `/`.
3. Pages project → Settings → Variables and Secrets → add secret
   `GEMINI_API_KEY` (from https://aistudio.google.com/apikey).
4. Redeploy. The frontend calls same-origin `/api/recode`, no URL config needed.

Standalone Worker instead: `npx wrangler deploy`, then
`npx wrangler secret put GEMINI_API_KEY`, and set `API_BASE` in `app.js`
to the Worker URL.

Live: https://reforgeui.moinulstudio.xyz
