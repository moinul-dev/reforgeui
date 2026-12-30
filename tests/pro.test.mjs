// Reforge Anything Pro tests — claim, license, admin, gates, ZIP,
// GitHub publish (mocked). No network, no real keys.
// Run: node --test "tests/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  handlePro,
  paymentConfig,
  validateClaim,
  generateLicenseKey,
  normalizeLicenseKey,
  verifyLicense,
  buildZip,
  crc32,
  validateZipFiles,
  normalizePages,
  PRO_PLAN,
} from "../worker.js";

const require = createRequire(import.meta.url);
const GitHub = require("../github-publish.js");

/* In-memory KV stand-in with the Cloudflare KV surface we use. */
function fakeKv() {
  const store = new Map();
  return {
    store,
    async get(key) { return store.has(key) ? store.get(key) : null; },
    async put(key, value) { store.set(key, String(value)); },
    async list({ prefix = "", limit = 1000 } = {}) {
      return {
        keys: [...store.keys()].filter((k) => k.startsWith(prefix))
          .slice(0, limit).map((name) => ({ name })),
      };
    },
  };
}

const ADMIN = "test-admin-key-not-real";
function envWith(kv, extra = {}) {
  return { RA_KV: kv, ADMIN_KEY: ADMIN, ...extra };
}
const post = (body, headers = {}) => new Request("https://reforgeui.pages.dev/api/pro", {
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(body),
});
const adminPost = (body) => post(body, { "x-admin-key": ADMIN });

async function claimAndApprove(kv, email = "buyer@example.com") {
  const claimRes = await handlePro(post({
    action: "claim", name: "Buyer", email, method: "bkash",
    reference: "TRX123456", plan: "pro-30d",
  }), envWith(kv));
  assert.equal(claimRes.status, 200);
  const { id } = await claimRes.json();
  const approveRes = await handlePro(adminPost({ action: "admin-decide", id, decision: "approve" }), envWith(kv));
  assert.equal(approveRes.status, 200);
  const { claim } = await approveRes.json();
  return { id, claim, licenseKey: claim.licenseKey };
}

/* ---------------- payment config: no numbers in repo ---------------- */

test("paymentConfig builds details from env only, honest fallback when unset", () => {
  const bare = paymentConfig({});
  assert.equal(bare.plan.priceUsd, 19);
  assert.equal(bare.plan.priceBdt, 999);
  assert.equal(bare.claimReady, false);
  for (const m of bare.methods) {
    assert.ok(!/\d{9,}/.test(m.detail), `no payment number leaked for ${m.id}: ${m.detail}`);
  }
  assert.match(bare.methods.find((m) => m.id === "bkash").detail, /email/);
  assert.match(bare.methods.find((m) => m.id === "payoneer").detail, /contact|Email/);

  const configured = paymentConfig({
    RA_KV: {}, PAY_BKASH_NUMBER: "01XXXXXXXXX", PAY_BINANCE_USDT_ADDRESS: "0xEXAMPLE",
  });
  assert.equal(configured.claimReady, true);
  assert.match(configured.methods.find((m) => m.id === "bkash").detail, /01XXXXXXXXX/);
  assert.match(configured.methods.find((m) => m.id === "bkash").detail, /৳999/);
  assert.match(configured.methods.find((m) => m.id === "binance-usdt").detail, /19 USDT/);
  assert.match(configured.methods.find((m) => m.id === "binance-usdt").detail, /BEP20\) only/);
});

/* ---------------- claim validation + storage honesty ---------------- */

test("validateClaim accepts a good claim, rejects bad input", () => {
  assert.ok(validateClaim({
    name: "A", email: "a@b.co", method: "nagad", reference: "X1",
  }).claim);
  for (const bad of [
    { name: "", email: "a@b.co", method: "bkash", reference: "X" },
    { name: "A", email: "not-an-email", method: "bkash", reference: "X" },
    { name: "A", email: "a@b.co", method: "card", reference: "X" },
    { name: "A", email: "a@b.co", method: "bkash", reference: "" },
    { name: "A", email: "a@b.co", method: "bkash", reference: "X", plan: "free" },
  ]) {
    assert.ok(validateClaim(bad).error, JSON.stringify(bad));
  }
});

test("claim without KV is an honest 503, never fake success", async () => {
  const res = await handlePro(post({
    action: "claim", name: "A", email: "a@b.co", method: "bkash", reference: "TRX1",
  }), {});
  assert.equal(res.status, 503);
  const data = await res.json();
  assert.match(data.error, /email hello@moinulstudio\.xyz/);
});

test("claim -> pending status, wrong email cannot read it", async () => {
  const kv = fakeKv();
  const res = await handlePro(post({
    action: "claim", name: "Buyer", email: "buyer@example.com",
    method: "rocket", reference: "TRX9",
  }), envWith(kv));
  assert.equal(res.status, 200);
  const { id, message } = await res.json();
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.match(message, /Claim ID/);

  const status = await handlePro(post(
    { action: "claim-status", id, email: "buyer@example.com" }), envWith(kv));
  assert.equal(status.status, 200);
  const data = await status.json();
  assert.equal(data.status, "pending");
  assert.equal(data.licenseKey, undefined);

  const wrong = await handlePro(post(
    { action: "claim-status", id, email: "someone@else.com" }), envWith(kv));
  assert.equal(wrong.status, 404);
});

/* ---------------- admin: fail closed, approve/reject/revoke ---------------- */

test("admin fails closed without ADMIN_KEY and rejects wrong keys", async () => {
  const kv = fakeKv();
  const noKey = await handlePro(adminPost({ action: "admin-list" }), { RA_KV: kv });
  assert.equal(noKey.status, 503);
  const wrong = await handlePro(post({ action: "admin-list" }, { "x-admin-key": "nope" }), envWith(kv));
  assert.equal(wrong.status, 401);
  const ok = await handlePro(adminPost({ action: "admin-list" }), envWith(kv));
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).claims, []);
});

test("approve issues a 30-day license; buyer retrieves it via claim status", async () => {
  const kv = fakeKv();
  const { id, claim, licenseKey } = await claimAndApprove(kv);
  assert.match(licenseKey, /^RA(-[A-Z0-9]{4}){4}$/);
  assert.equal(claim.status, "approved");
  const days = (Date.parse(claim.licenseExpiresAt) - Date.now()) / 86400000;
  assert.ok(days > 29 && days <= 30, `expiry ~30 days, got ${days}`);

  // License record is stored by hash only — plain key is not a KV key.
  for (const key of kv.store.keys()) {
    if (key.startsWith("license:")) assert.ok(!key.includes(licenseKey));
  }

  const status = await handlePro(post(
    { action: "claim-status", id, email: "buyer@example.com" }), envWith(kv));
  const data = await status.json();
  assert.equal(data.status, "approved");
  assert.equal(data.licenseKey, licenseKey);

  // Approving again is idempotent (same key, no double issue).
  const again = await handlePro(adminPost(
    { action: "admin-decide", id, decision: "approve" }), envWith(kv));
  assert.equal((await again.json()).claim.licenseKey, licenseKey);
});

test("verifyLicense: valid, unknown, expired, revoked", async () => {
  const kv = fakeKv();
  const { id, licenseKey } = await claimAndApprove(kv);
  const license = await verifyLicense(envWith(kv), licenseKey.toLowerCase());
  assert.equal(license.plan, PRO_PLAN.id);
  assert.equal(normalizeLicenseKey(" ra-abcd "), "RA-ABCD");

  await assert.rejects(() => verifyLicense(envWith(kv), "RA-XXXX-XXXX-XXXX-XXXX"),
    (e) => e.status === 401);
  await assert.rejects(() => verifyLicense(envWith(kv), ""), (e) => e.status === 401);
  await assert.rejects(() => verifyLicense({}, licenseKey), (e) => e.status === 503);

  // Expire it in storage.
  const licKey = [...kv.store.keys()].find((k) => k.startsWith("license:"));
  const record = JSON.parse(kv.store.get(licKey));
  record.expiresAt = new Date(Date.now() - 1000).toISOString();
  kv.store.set(licKey, JSON.stringify(record));
  await assert.rejects(() => verifyLicense(envWith(kv), licenseKey),
    (e) => e.status === 403 && /expired/.test(e.message));

  // Revoke path.
  const kv2 = fakeKv();
  const second = await claimAndApprove(kv2, "two@example.com");
  const revoke = await handlePro(adminPost(
    { action: "admin-revoke", id: second.id }), envWith(kv2));
  assert.equal(revoke.status, 200);
  await assert.rejects(() => verifyLicense(envWith(kv2), second.licenseKey),
    (e) => e.status === 403 && /revoked/.test(e.message));
  void id;
});

test("reject after approve revokes the issued key", async () => {
  const kv = fakeKv();
  const { id, licenseKey } = await claimAndApprove(kv);
  const res = await handlePro(adminPost(
    { action: "admin-decide", id, decision: "reject" }), envWith(kv));
  assert.equal((await res.json()).claim.status, "rejected");
  await assert.rejects(() => verifyLicense(envWith(kv), licenseKey),
    (e) => e.status === 403);
});

test("generateLicenseKey format and uniqueness", () => {
  const keys = new Set(Array.from({ length: 50 }, () => generateLicenseKey()));
  assert.equal(keys.size, 50);
  for (const k of keys) assert.match(k, /^RA(-[A-Z0-9]{4}){4}$/);
});

/* ---------------- Pro gates: no license, no feature ---------------- */

test("multipage/deep-refine/zip/export all refuse without a valid license", async () => {
  const kv = fakeKv();
  const env = envWith(kv);
  const blueprint = { title: "Shop", summary: "A shop", sections: ["Hero"], features: ["Cart"] };
  const cases = [
    { action: "multipage", outputType: "website", blueprint },
    { action: "multipage", licenseKey: "RA-FAKE-FAKE-FAKE-FAKE", outputType: "website", blueprint },
    { action: "deep-refine", outputType: "website", blueprint, mode: "beautify", current: { html: "<main>x</main>", css: "", js: "" } },
    { action: "zip", files: [{ path: "index.html", content: "<h1>x</h1>" }] },
    { action: "export", project: { title: "X", html: "<main>x</main>" } },
    { action: "license-check", licenseKey: "RA-FAKE-FAKE-FAKE-FAKE" },
  ];
  for (const body of cases) {
    const res = await handlePro(post(body), env);
    assert.equal(res.status, 401, body.action);
    assert.match((await res.json()).error, /license/i);
  }
});

test("zip with a valid license returns a real ZIP; bad paths rejected", async () => {
  const kv = fakeKv();
  const { licenseKey } = await claimAndApprove(kv);
  const res = await handlePro(post({
    action: "zip", licenseKey, name: "My Shop!",
    files: [
      { path: "index.html", content: "<h1>Hello</h1>" },
      { path: "style.css", content: "body{margin:0}" },
      { path: "app.js", content: "console.log(1)" },
    ],
  }), envWith(kv));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /application\/zip/);
  assert.match(res.headers.get("content-disposition"), /my-shop\.zip/);
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.equal(bytes[0], 0x50); // P
  assert.equal(bytes[1], 0x4b); // K
  const text = new TextDecoder().decode(bytes);
  for (const name of ["index.html", "style.css", "app.js"]) assert.ok(text.includes(name));

  for (const files of [
    [{ path: "../evil.html", content: "x" }],
    [{ path: "/abs.html", content: "x" }],
    [{ path: "run.exe", content: "x" }],
    [{ path: "index.html", content: "x" }, { path: "index.html", content: "y" }],
    [],
  ]) {
    const bad = await handlePro(post({ action: "zip", licenseKey, files }), envWith(kv));
    assert.equal(bad.status, 400, JSON.stringify(files));
  }
});

test("buildZip structure + crc32 known value", () => {
  // CRC-32 of "123456789" is the standard check value 0xCBF43926.
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const zip = buildZip([{ path: "a.txt", content: "hello" }]);
  const view = new DataView(zip.buffer);
  assert.equal(view.getUint32(0, true), 0x04034b50); // local header
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50); // end record
  assert.equal(view.getUint16(zip.length - 22 + 10, true), 1); // entry count
  assert.ok(validateZipFiles([{ path: "ok-page.html", content: "x" }]).files);
});

test("export with license returns importable project JSON", async () => {
  const kv = fakeKv();
  const { licenseKey } = await claimAndApprove(kv);
  const res = await handlePro(post({
    action: "export", licenseKey,
    project: {
      title: "Bakery", summary: "Cosy", outputType: "website",
      blueprint: { title: "Bakery", sections: ["Menu"] },
      html: "<main>Menu</main>", css: "body{}", js: "",
      pages: [{ path: "index.html", title: "Home", html: "<main>Hi</main>" }],
    },
  }), envWith(kv));
  assert.equal(res.status, 200);
  const data = await res.json();
  const parsed = JSON.parse(data.content);
  assert.equal(parsed.format, "reforge-anything-project");
  assert.equal(parsed.title, "Bakery");
  assert.equal(parsed.pages.length, 1);
});

/* ---------------- multi-page normalization ---------------- */

test("normalizePages sanitizes, dedupes, puts index first, builds docs", () => {
  const pages = normalizePages([
    { path: "about.html", title: "About", html: `<main><h1>About</h1><script>alert(1)</script><a href="index.html">Home</a></main>` },
    { path: "index.html", title: "Home", html: `<main><h1>Home page with enough content here</h1><a href="about.html">About</a></main>` },
    { path: "index.html", title: "Dupe", html: "<main>duplicate page content here ok</main>" },
    { path: "../evil.html", title: "Evil", html: "<main>evil page content here ok ok</main>" },
    { path: "tiny.html", title: "Tiny", html: "<p>x</p>" },
  ], { title: "Site", summary: "A site", css: "body{margin:0}", js: "console.log(1)" });
  assert.deepEqual(pages.map((p) => p.path), ["index.html", "about.html"]);
  assert.ok(!pages[1].html.includes("<script>"));
  assert.match(pages[0].document_html, /<link rel="stylesheet" href="style\.css">/);
  assert.match(pages[0].document_html, /<script src="app\.js"><\/script>/);
  assert.match(pages[0].preview_html, /body\{margin:0\}/);
});

/* ---------------- GitHub publish (mocked fetch) ---------------- */

test("buildProjectFiles splits single builds and keeps multi-page files", () => {
  const single = GitHub.buildProjectFiles({
    title: "Bakery", summary: "Cosy", html: "<main>Hi</main>", css: "body{}", js: "1",
  });
  assert.deepEqual(single.map((f) => f.path), ["index.html", "style.css", "app.js", "README.md"]);
  assert.match(single[0].content, /style\.css/);

  const multi = GitHub.buildProjectFiles({
    title: "Shop", css: "body{}", js: "",
    pages: [
      { path: "index.html", title: "Home", html: "<main>H</main>", document_html: "<html>home</html>" },
      { path: "about.html", title: "About", html: "<main>A</main>", document_html: "<html>about</html>" },
    ],
  });
  assert.deepEqual(multi.map((f) => f.path),
    ["index.html", "about.html", "style.css", "app.js", "README.md"]);
  assert.equal(multi[1].content, "<html>about</html>");
});

test("publishToGitHub creates repo, uploads files, enables Pages (mock)", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null,
      auth: opts.headers.Authorization });
    const reply = (status, data) => ({ status, ok: status < 300, json: async () => data });
    if (url.endsWith("/user")) return reply(200, { login: "someuser" });
    if (url.endsWith("/user/repos")) {
      return reply(201, { html_url: "https://github.com/someuser/my-site", default_branch: "main" });
    }
    if (url.includes("/contents/")) return reply(201, { content: {} });
    if (url.endsWith("/pages")) return reply(201, { html_url: "https://someuser.github.io/my-site/" });
    return reply(404, { message: "not found" });
  };
  const out = await GitHub.publishToGitHub({
    token: "test-token", repoName: "My Site!",
    files: GitHub.buildProjectFiles({ title: "My Site", html: "<main>Hi</main>", css: "", js: "" }),
    fetchImpl,
  });
  assert.equal(out.repo, "my-site");
  assert.equal(out.repoUrl, "https://github.com/someuser/my-site");
  assert.equal(out.pagesUrl, "https://someuser.github.io/my-site/");
  // Token only ever goes to api.github.com.
  for (const c of calls) {
    assert.ok(c.url.startsWith("https://api.github.com/"), c.url);
    assert.equal(c.auth, "Bearer test-token");
  }
  const uploads = calls.filter((c) => c.url.includes("/contents/"));
  assert.equal(uploads.length, 4);
  assert.ok(uploads.every((c) => typeof c.body.content === "string" && c.body.content.length));
});

test("publishToGitHub refuses to overwrite an existing repo", async () => {
  const fetchImpl = async (url) => {
    const reply = (status, data) => ({ status, ok: status < 300, json: async () => data });
    if (url.endsWith("/user")) return reply(200, { login: "someuser" });
    if (url.endsWith("/user/repos")) return reply(422, { message: "name already exists" });
    return reply(404, {});
  };
  await assert.rejects(
    () => GitHub.publishToGitHub({
      token: "t", repoName: "taken",
      files: [{ path: "index.html", content: "x" }], fetchImpl,
    }),
    /already exists/);
  await assert.rejects(
    () => GitHub.publishToGitHub({ token: "", repoName: "x", files: [{}], fetchImpl }),
    /token/);
});
