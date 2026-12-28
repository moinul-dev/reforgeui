// ReforgeUI Worker — analyzes a public page's layout/design and asks Gemini
// to write brand-new, clean HTML+CSS from scratch (not a raw copy).
// Secret required: GEMINI_API_KEY (Worker Settings > Variables and Secrets).

const MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.1-flash-lite"];
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status, headers: { "Content-Type": "application/json", ...CORS },
  });
}

function validateUrl(raw) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch { return null; }
  if (!["http:", "https:"].includes(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return null;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return null;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return null;
  if (host === "::1" || host.startsWith("[")) return null;
  return u;
}

const strip = (s) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const pick = (html, re, n) => [...html.matchAll(re)].map(m => strip(m[1])).filter(Boolean).slice(0, n);

function analyze(html, url) {
  const head = html.slice(0, 60000);
  const colors = {};
  for (const m of html.matchAll(/#[0-9a-fA-F]{6}\b/g)) {
    const c = m[0].toLowerCase(); colors[c] = (colors[c] || 0) + 1;
  }
  const topColors = Object.entries(colors).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([c]) => c);
  const fonts = [...new Set([...html.matchAll(/font-family\s*:\s*([^;}"']+)/gi)]
    .map(m => m[1].trim()).filter(f => f.length < 60))].slice(0, 6);
  const sections = [...new Set([...html.matchAll(/<(header|nav|main|section|article|aside|footer|form)\b[^>]*(?:class|id)="([^"]{0,60})"/gi)]
    .map(m => `${m[1]}.${m[2].split(/\s+/)[0]}`))].slice(0, 25);
  const bodyText = strip(html.replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " "));
  // Simplified DOM outline (tag + class) so the model can mirror structure
  const outline = [...html.matchAll(/<(header|nav|main|section|article|aside|footer|div|ul|form|h1|h2|button|a)\b([^>]*)>/gi)]
    .map(m => {
      const cls = (m[2].match(/class="([^"]{0,50})"/) || [])[1] || "";
      return m[1].toLowerCase() + (cls ? "." + cls.split(/\s+/).slice(0, 2).join(".") : "");
    }).slice(0, 120);
  const cssVars = {};
  for (const m of html.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]{1,60});/g)) cssVars[m[1]] = m[2].trim();
  const styleBlocks = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map(m => m[1]).join("\n").slice(0, 6000);
  const stylesheetUrls = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/gi)]
    .map(m => m[1]).slice(0, 3);
  return {
    url: url.href,
    title: strip((head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || ""),
    description: ((head.match(/<meta[^>]+name="description"[^>]+content="([^"]*)"/i) || [])[1] || "").slice(0, 300),
    headings: {
      h1: pick(html, /<h1[^>]*>([\s\S]*?)<\/h1>/gi, 5),
      h2: pick(html, /<h2[^>]*>([\s\S]*?)<\/h2>/gi, 12),
      h3: pick(html, /<h3[^>]*>([\s\S]*?)<\/h3>/gi, 12),
    },
    navLinks: pick(html, /<a[^>]*>([\s\S]{1,60}?)<\/a>/gi, 20),
    buttons: pick(html, /<button[^>]*>([\s\S]*?)<\/button>/gi, 10),
    imageAlts: [...html.matchAll(/<img[^>]+alt="([^"]{2,80})"/gi)].map(m => m[1]).slice(0, 10),
    sections, topColors, fonts, outline, cssVars, styleBlocks, stylesheetUrls,
    textSample: bodyText.slice(0, 3500),
  };
}

async function gemini(env, summary) {
  const prompt = `You are a senior front-end developer. Below is a structured summary of a public web page's layout and design.
Write BRAND-NEW, clean HTML and CSS from scratch that recreates the SAME layout, structure and visual design as closely as possible.
Fidelity rules (most important):
- Mirror the DOM outline order: same sections in same order, same nav items count, same hero composition, same card/grid counts.
- Use the exact color palette (topColors + cssVars) and font mood from the summary; match dark/light theme, border radius, spacing rhythm and button styles from styleBlocks/linkedCss.
- Match proportions: hero height feel, container width, heading sizes relative to body text.
Rules:
- Semantic HTML5 (header/nav/main/section/footer), well-indented, comments per section.
- Modern CSS: variables, flex/grid, mobile-responsive with media queries. No frameworks, no JavaScript needed.
- Match the color palette and typography mood from the summary.
- Use short original placeholder-style copy inspired by the headings (do NOT reproduce long copyrighted text, logos or trademark assets; use CSS shapes/gradients instead of their images).
- Make it look polished and COMPLETE: rebuild EVERY section from the outline (nav, hero, all content sections, cards, pricing/FAQ if present, footer). Do not stop at the hero.
- Aim for a full page: substantial HTML (typically 6000+ characters) and detailed CSS (4000+ characters) with hover states and responsive breakpoints.

Return ONLY valid JSON, no markdown fences:
{"html": "<body content only, no <html>/<head>>", "css": "<full CSS>", "summary": "<2-3 sentences: what you rebuilt and key design choices>"}

PAGE SUMMARY:
${JSON.stringify(summary, null, 1)}`;
  let lastErr = "", bestSmall = null;
  for (const model of MODELS) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      { method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", maxOutputTokens: 16384 },
        }) });
    if (!res.ok) { lastErr = `${model}: HTTP ${res.status}`; continue; }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
    try {
      const out = JSON.parse(text.replace(/^```(?:json)?|```$/g, "").trim());
      if (out.html && out.css && out.html.length >= 3000) return out;
      if (out.html && out.css) { if (!bestSmall || out.html.length > bestSmall.html.length) bestSmall = out; lastErr = model + ": output too small, retrying fuller"; continue; }
      lastErr = `${model}: missing html/css`;
    } catch { lastErr = `${model}: invalid JSON`; }
  }
  if (bestSmall) return bestSmall;
  throw new Error("Gemini generation failed (" + lastErr + ")");
}

// Per-IP anti-abuse throttle (isolate-local). Generous on purpose: the
// product promise is unlimited generations; this only stops quota-draining
// bursts against the shared free Gemini allocation.
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now(), WINDOW = 10 * 60 * 1000, MAX = 12;
  const arr = (hits.get(ip) || []).filter((t) => now - t < WINDOW);
  if (arr.length >= MAX) { hits.set(ip, arr); return true; }
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return false;
}
const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export async function handleRecode(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return json({ error: "POST only" }, 405);
  if (rateLimited(request.headers.get("cf-connecting-ip") || "unknown")) {
    return json({ error: "Too many generations in a short time. Please wait a few minutes and try again." }, 429);
  }
  if (!env.GEMINI_API_KEY) return json({ error: "GEMINI_API_KEY secret is not set on the Worker." }, 500);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
  const url = validateUrl(body.url);
  if (!url) return json({ error: "Please enter a valid public http(s) URL." }, 400);

  let html;
  try {
    const res = await fetch(url.href, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ReforgeUI/1.0)", "Accept": "text/html" },
      redirect: "follow",
    });
    // A public URL must not redirect us into a private/internal address.
    if (res.url && !validateUrl(res.url)) return json({ error: "That URL redirects to a non-public address." }, 400);
    if (!res.ok) return json({ error: `Target site returned HTTP ${res.status}. It may block bots.` }, 502);
    const type = res.headers.get("content-type") || "";
    if (!type.includes("html")) return json({ error: "That URL is not an HTML page." }, 400);
    html = (await res.text()).slice(0, 600000);
  } catch (e) {
    return json({ error: "Could not fetch that page: " + e.message }, 502);
  }

  const summary = analyze(html, url);
  // Pull up to 2 linked stylesheets for real design tokens (best effort)
  summary.linkedCss = "";
  for (const href of summary.stylesheetUrls.slice(0, 2)) {
    try {
      const cssUrl = new URL(href, url);
      if (!validateUrl(cssUrl.href)) continue;
      const r = await fetch(cssUrl.href, { headers: { "User-Agent": "Mozilla/5.0 (compatible; ReforgeUI/1.0)" } });
      if (r.ok) summary.linkedCss += (await r.text()).slice(0, 5000) + "\n";
    } catch { /* ignore */ }
  }
  delete summary.stylesheetUrls;
  try {
    const out = await gemini(env, summary);
    const combined = `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escHtml(summary.title || "Reforged Page")}</title>\n<style>\n${out.css}\n</style>\n</head>\n<body>\n${out.html}\n</body>\n</html>`;
    return json({ html: out.html, css: out.css, combined_html: combined,
                  summary: out.summary || "", source: { title: summary.title, url: url.href } });
  } catch (e) {
    return json({ error: e.message }, 502);
  }
}

export default { fetch: (request, env) => {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/recode") return handleRecode(request, env);
  return json({ ok: true, service: "ReforgeUI Worker", endpoint: "POST /api/recode" });
} };
