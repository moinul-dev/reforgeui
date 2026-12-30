// Reforge Anything backend tests — pure functions + request validation.
// Run: node --test tests/   (no network, no API key needed)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  handleRecode,
  validateUrl,
  resolveRedirect,
  validateScreenshot,
  normalizeBlueprint,
  parseGeminiJson,
  sanitizeHtml,
  sanitizeCss,
  buildCombinedHtml,
  computeCheck,
  hasExternalAssets,
  LIMITS,
} from "../worker.js";

/* ---------------- validateUrl / SSRF ---------------- */

test("validateUrl allows normal public URLs", () => {
  for (const url of [
    "https://example.com",
    "https://example.com/path?q=1#frag",
    "http://sub.domain.example.co.uk/page",
    "https://example.com:443/page", // default port
    "http://example.com:80/page",   // default port
    "https://8.8.8.8/page",         // public IPv4
    "https://[2606:4700:4700::1111]/page", // public IPv6
    "https://[::ffff:8.8.8.8]/page",       // mapped public IPv4
  ]) {
    assert.ok(validateUrl(url), `expected allowed: ${url}`);
  }
});

test("validateUrl blocks non-http, credentials and custom ports", () => {
  for (const url of [
    "ftp://example.com/file",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "https://user:pass@example.com/",
    "https://user@example.com/",
    "https://example.com:8443/",
    "http://example.com:8080/",
    "not a url",
    "",
  ]) {
    assert.equal(validateUrl(url), null, `expected blocked: ${url}`);
  }
});

test("validateUrl blocks localhost / internal / metadata hosts", () => {
  for (const url of [
    "http://localhost/",
    "http://localhost:3000/",
    "http://app.localhost/",
    "http://printer.local/",
    "http://db.internal/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://metadata/",
    "http://intranet/", // single-label name
    "http://home.arpa/",
  ]) {
    assert.equal(validateUrl(url), null, `expected blocked: ${url}`);
  }
});

test("validateUrl blocks private/reserved IPv4 ranges", () => {
  for (const url of [
    "http://127.0.0.1/",
    "http://127.5.0.1/",
    "http://10.0.0.5/",
    "http://172.16.0.1/",
    "http://172.31.255.255/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data/", // cloud metadata
    "http://100.64.0.1/",   // CGNAT
    "http://0.0.0.0/",
    "http://198.18.0.1/",   // benchmarking
    "http://192.0.2.1/",    // TEST-NET-1
    "http://224.0.0.1/",    // multicast
    "http://255.255.255.255/",
    "http://2130706433/",   // decimal form of 127.0.0.1 (URL parser normalizes)
    "http://0x7f000001/",   // hex form of 127.0.0.1
  ]) {
    assert.equal(validateUrl(url), null, `expected blocked: ${url}`);
  }
  assert.ok(validateUrl("http://172.32.0.1/"), "172.32 is public");
  assert.ok(validateUrl("http://192.169.0.1/"), "192.169 is public");
});

test("validateUrl blocks private/reserved IPv6 ranges", () => {
  for (const url of [
    "http://[::1]/",              // loopback
    "http://[::]/",               // unspecified
    "http://[fe80::1]/",          // link-local
    "http://[fc00::1]/",          // unique local
    "http://[fd12:3456::1]/",     // unique local
    "http://[ff02::1]/",          // multicast
    "http://[2001:db8::1]/",      // documentation
    "http://[::ffff:127.0.0.1]/", // mapped loopback
    "http://[::ffff:10.0.0.1]/",  // mapped private
    "http://[64:ff9b::a9fe:a9fe]/", // NAT64 embedding metadata IP
  ]) {
    assert.equal(validateUrl(url), null, `expected blocked: ${url}`);
  }
});

test("resolveRedirect validates every redirect hop", () => {
  const from = new URL("https://example.com/start");
  assert.equal(resolveRedirect(from, "/next")?.href, "https://example.com/next");
  assert.equal(resolveRedirect(from, "https://other.example.org/x")?.href, "https://other.example.org/x");
  assert.equal(resolveRedirect(from, "http://127.0.0.1/admin"), null);
  assert.equal(resolveRedirect(from, "http://169.254.169.254/"), null);
  assert.equal(resolveRedirect(from, "https://example.com:8443/"), null);
  assert.equal(resolveRedirect(from, "file:///etc/passwd"), null);
});

/* ---------------- screenshot validation ---------------- */

const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2, 3, 4];
const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3, 4, 5];
const WEBP_HEAD = [...Buffer.from("RIFF"), 0x24, 0, 0, 0, ...Buffer.from("WEBPVP8 ")];

test("validateScreenshot accepts PNG/JPEG/WebP with matching magic bytes", () => {
  assert.equal(validateScreenshot({ mimeType: "image/png", data: b64(PNG_HEAD) }).ok, true);
  assert.equal(validateScreenshot({ mimeType: "image/jpeg", data: b64(JPEG_HEAD) }).ok, true);
  assert.equal(validateScreenshot({ mimeType: "image/webp", data: b64(WEBP_HEAD) }).ok, true);
});

test("validateScreenshot rejects wrong mime, prefix, bad base64 and magic mismatch", () => {
  assert.equal(validateScreenshot({ mimeType: "image/gif", data: b64(PNG_HEAD) }).ok, false);
  assert.equal(validateScreenshot({ mimeType: "image/png", data: "data:image/png;base64," + b64(PNG_HEAD) }).ok, false);
  assert.equal(validateScreenshot({ mimeType: "image/png", data: "!!!not-base64!!!" }).ok, false);
  assert.equal(validateScreenshot({ mimeType: "image/png", data: b64(JPEG_HEAD) }).ok, false, "jpeg bytes as png");
  assert.equal(validateScreenshot({ mimeType: "image/webp", data: b64(PNG_HEAD) }).ok, false, "png bytes as webp");
  assert.equal(validateScreenshot(null).ok, false);
  assert.equal(validateScreenshot({ mimeType: "image/png", data: "" }).ok, false);
});

test("validateScreenshot enforces the 3MB decoded limit", () => {
  const big = Buffer.alloc(LIMITS.screenshotBytes + 1);
  Buffer.from(PNG_HEAD).copy(big);
  const result = validateScreenshot({ mimeType: "image/png", data: big.toString("base64") });
  assert.equal(result.ok, false);
  assert.match(result.error, /3MB/);
});

/* ---------------- blueprint normalize + Gemini JSON ---------------- */

test("normalizeBlueprint fixes types, aliases, dedupe and caps", () => {
  const bp = normalizeBlueprint({
    name: "  Pixel Quest  ",
    description: "A tiny game",
    sections: "Menu\nPlayfield\nMenu\nGame over",
    functionality: ["Jump, Run", { title: "Score" }, "Score"],
    colors: "#111111 background, #f59e0b accent",
    font: "Chunky rounded sans",
    interactions: "keyboard arrows; touch buttons",
    notes: 42,
  });
  assert.equal(bp.title, "Pixel Quest");
  assert.equal(bp.summary, "A tiny game");
  assert.deepEqual(bp.sections, ["Menu", "Playfield", "Game over"]);
  assert.deepEqual(bp.palette, ["#111111 background", "#f59e0b accent"]);
  assert.equal(bp.typography, "Chunky rounded sans");
  assert.deepEqual(bp.interactions, ["keyboard arrows", "touch buttons"]);
  assert.equal(bp.notes, "");
  assert.ok(bp.features.includes("Score"));
});

test("normalizeBlueprint always returns the full contract shape", () => {
  const bp = normalizeBlueprint(null);
  assert.deepEqual(Object.keys(bp).sort(),
    ["features", "interactions", "notes", "palette", "sections", "summary", "title", "typography"]);
  assert.equal(typeof bp.title, "string");
  for (const key of ["sections", "features", "palette", "interactions"]) assert.ok(Array.isArray(bp[key]));
  const fallback = normalizeBlueprint({}, { title: "From Source", sections: ["Hero"] });
  assert.equal(fallback.title, "From Source");
  assert.deepEqual(fallback.sections, ["Hero"]);
});

test("parseGeminiJson strips fences and surrounding prose", () => {
  assert.deepEqual(parseGeminiJson('{"a":1}'), { a: 1 });
  assert.deepEqual(parseGeminiJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseGeminiJson('Here is the result:\n{"a":{"b":2}}\nHope that helps!'), { a: { b: 2 } });
  assert.equal(parseGeminiJson("not json at all"), null);
  assert.equal(parseGeminiJson("[1,2,3]"), null);
  assert.equal(parseGeminiJson(null), null);
});

/* ---------------- sanitize ---------------- */

test("sanitizeHtml removes dangerous tags, handlers and javascript: URLs", () => {
  const dirty = `<section onclick="steal()"><script>alert(1)</script>`
    + `<iframe src="https://evil.example"></iframe><object data="x.swf"></object>`
    + `<embed src="x.swf"><a href="javascript:alert(1)">click</a>`
    + `<a href="JaVaScRiPt:alert(2)">two</a><img src="x" onerror="alert(3)" alt="pic">`
    + `<button onmouseover="x()">Go</button></section>`;
  const clean = sanitizeHtml(dirty);
  assert.ok(!/<script|<iframe|<object|<embed/i.test(clean), clean);
  assert.ok(!/onclick|onerror|onmouseover/i.test(clean), clean);
  assert.ok(!/javascript:/i.test(clean), clean);
  assert.match(clean, /<section>/);
  assert.match(clean, />Go<\/button>/);
});

test("sanitizeHtml removes external assets but keeps https anchor links", () => {
  const clean = sanitizeHtml(
    `<img src="https://cdn.example.com/a.png" alt="A">`
    + `<img src="//cdn.example.com/b.png" alt="B">`
    + `<a href="https://example.com/about">About</a>`
    + `<div style="background:url(https://cdn.example.com/c.png)">x</div>`);
  assert.ok(!clean.includes("cdn.example.com"), clean);
  assert.match(clean, /href="https:\/\/example\.com\/about"/);
  assert.match(clean, /alt="A"/);
});

test("sanitizeCss removes @import and external url()", () => {
  const clean = sanitizeCss(
    `@import url("https://fonts.example.com/x.css");\n`
    + `.a{background:url(https://cdn.example.com/a.png);color:red}\n`
    + `.b{background:linear-gradient(#111,#222)}`);
  assert.ok(!clean.includes("@import"), clean);
  assert.ok(!clean.includes("example.com"), clean);
  assert.match(clean, /linear-gradient/);
});

test("buildCombinedHtml escapes title and </script> inside js", () => {
  const combined = buildCombinedHtml({
    title: `<b>"Quest"</b>`,
    summary: "A game",
    html: "<main><h1>Quest</h1></main>",
    css: "body{margin:0}",
    js: `const s = "</script><script>alert(1)";`,
  });
  assert.match(combined, /<title>&lt;b&gt;&quot;Quest&quot;&lt;\/b&gt;<\/title>/);
  assert.ok(combined.includes("<\\/script>"), combined);
  assert.equal((combined.match(/<\/script>/g) || []).length, 1, "only the real closing tag");
  assert.match(combined, /<meta name="viewport"/);
  assert.match(combined, /<meta name="description"/);
});

/* ---------------- check score ---------------- */

const GOOD_BLUEPRINT = {
  title: "Focus Garden", summary: "A calm task app",
  sections: ["Header", "Task list", "Stats"],
  features: ["Add task", "Complete task"],
  palette: ["#0f172a background"], typography: "Clean sans",
  interactions: ["Add and complete tasks"], notes: "",
};
const GOOD = {
  html: `<header><nav><a href="#tasks">Tasks</a></nav></header>`
    + `<main><section id="tasks"><h1>Focus Garden task list</h1>`
    + `<form id="add-form"><label for="task-input">Add task</label>`
    + `<input id="task-input" type="text"><button type="submit">Add task</button></form>`
    + `<ul id="list"></ul><p>Complete task to grow your stats.</p></section>`
    + `<section><h2>Stats</h2><p id="stats">0 done</p></section></main>`
    + `<footer>Focus Garden</footer>`,
  css: `:root{--bg:#0f172a}body{margin:0;font-family:system-ui;background:var(--bg);color:#fff}`
    + `main{max-width:60rem;margin:auto;padding:1rem}section{margin:2rem 0}`
    + `@media (max-width:640px){main{padding:.5rem}h1{font-size:1.5rem}}`,
  js: `"use strict";const KEY="focus-garden";let tasks=[];try{tasks=JSON.parse(localStorage.getItem(KEY)||"[]")}catch(e){}`
    + `const form=document.getElementById("add-form");form.addEventListener("submit",(e)=>{e.preventDefault();`
    + `const input=document.getElementById("task-input");if(!input.value.trim())return;`
    + `tasks.push({text:input.value.trim(),done:false});localStorage.setItem(KEY,JSON.stringify(tasks));input.value="";render();});`
    + `function render(){document.getElementById("list").innerHTML=tasks.map(t=>"<li>"+t.text+"</li>").join("");}render();`,
};

test("computeCheck scores a complete app highly with labelled items", () => {
  const check = computeCheck({ ...GOOD, blueprint: GOOD_BLUEPRINT, outputType: "app" });
  assert.ok(check.score >= 85, `score was ${check.score}: ${JSON.stringify(check.items)}`);
  assert.ok(check.items.length >= 6);
  for (const item of check.items) {
    assert.equal(typeof item.label, "string");
    assert.equal(typeof item.ok, "boolean");
    assert.equal(typeof item.detail, "string");
  }
  assert.equal(check.items.find(i => i.label === "No external assets").ok, true);
  assert.equal(check.items.find(i => i.label === "Working app essentials").ok, true);
});

test("computeCheck flags external assets and missing basics", () => {
  const bad = computeCheck({
    html: `<div><img src="https://cdn.example.com/x.png"><h1>Hi</h1></div>`,
    css: `@import url("https://fonts.example.com/x.css");div{color:red}`,
    js: "",
    blueprint: GOOD_BLUEPRINT,
    outputType: "website",
  });
  assert.ok(bad.score < 50, `score was ${bad.score}`);
  assert.equal(bad.items.find(i => i.label === "No external assets").ok, false);
  assert.equal(bad.items.find(i => i.label === "Responsive layout").ok, false);
  assert.equal(bad.items.find(i => i.label === "Working JavaScript interaction").ok, false);
  assert.equal(hasExternalAssets(GOOD.html, GOOD.css), false);
});

test("computeCheck recognises playable-game essentials", () => {
  const check = computeCheck({
    html: `<header><h1>Pixel Quest</h1></header><main><section>`
      + `<p>Score: <span id="score">0</span></p><canvas id="game" width="480" height="320"></canvas>`
      + `<button id="restart" type="button">Restart</button></section></main><footer>Arrows or touch</footer>`,
    css: `body{margin:0}canvas{width:100%;max-width:30rem}@media (max-width:600px){canvas{height:auto}}`,
    js: `"use strict";let score=0;const c=document.getElementById("game");`
      + `document.addEventListener("keydown",(e)=>{if(e.key.startsWith("Arrow")){e.preventDefault();score++;}});`
      + `c.addEventListener("touchstart",()=>{score++;});`
      + `document.getElementById("restart").addEventListener("click",()=>{score=0;});`,
    blueprint: { ...GOOD_BLUEPRINT, sections: ["Playfield", "Score"], features: ["Restart"] },
    outputType: "game",
  });
  assert.equal(check.items.find(i => i.label === "Playable game essentials").ok, true);
});

/* ---------------- request validation (no network / no key) ---------------- */

const post = (body) => new Request("https://reforgeui.pages.dev/api/recode", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

test("handleRecode validates actions and inputs with clear errors", async () => {
  const cases = [
    [{ action: "nope" }, /action must be/],
    [{}, /action must be/],
    [{ action: "study", inputType: "url", outputType: "website", url: "http://127.0.0.1/" }, /valid public/],
    [{ action: "study", inputType: "idea", outputType: "app", idea: "x".repeat(LIMITS.ideaChars + 1) }, /4000/],
    [{ action: "study", inputType: "idea", outputType: "app", idea: "  " }, /describe your idea/],
    [{ action: "study", inputType: "screenshot", outputType: "game", image: { mimeType: "image/png", data: b64(JPEG_HEAD) } }, /do not match/],
    [{ action: "study", inputType: "video", outputType: "app" }, /inputType must be one of/],
    [{ action: "build", outputType: "app", blueprint: { notes: "x".repeat(LIMITS.blueprintJsonChars) } }, /20000/],
    [{ action: "build", outputType: "app" }, /blueprint object is required/],
    [{ action: "refine", outputType: "game", mode: "custom", blueprint: {}, current: { html: "<main></main>", css: "", js: "" } }, /needs an instruction/],
    [{ action: "refine", outputType: "game", mode: "beautify", blueprint: {}, current: { html: "x".repeat(LIMITS.currentCodeChars + 1), css: "", js: "" } }, /120000/],
    [{ url: "http://169.254.169.254/latest/meta-data/" }, /valid public/], // legacy flow, SSRF-blocked
  ];
  for (const [body, pattern] of cases) {
    const res = await handleRecode(post(body), {});
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 80));
    const data = await res.json();
    assert.match(data.error, pattern);
  }
});

test("handleRecode has NO rate limit / generation limit", async () => {
  // Far more requests than the old 12-per-10-minutes throttle: every one
  // must be answered on its own merits (400 validation), never 429.
  for (let i = 0; i < 30; i++) {
    const res = await handleRecode(post({ action: "study", inputType: "idea", outputType: "app", idea: "" }), {});
    assert.notEqual(res.status, 429);
    assert.equal(res.status, 400);
  }
});

test("handleRecode answers OPTIONS and rejects non-POST", async () => {
  const options = await handleRecode(new Request("https://x.example/api/recode", { method: "OPTIONS" }), {});
  assert.equal(options.status, 200);
  const get = await handleRecode(new Request("https://x.example/api/recode", { method: "GET" }), {});
  assert.equal(get.status, 405);
});
