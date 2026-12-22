// ReforgeUI frontend.
// API: same-origin /api/recode (Cloudflare Pages Function) by default.
// Using the standalone Worker instead? Set API_BASE to its URL, e.g.
// const API_BASE = "https://reforgeui.<your-subdomain>.workers.dev";
const API_BASE = "";

const $ = (id) => document.getElementById(id);
const form = $("urlForm"), input = $("urlInput"), btn = $("generateBtn");
const statusBox = $("status"), statusText = $("statusText"), errorBox = $("error");
let result = null, activeTab = "combined";


document.querySelectorAll(".chip").forEach(c =>
  c.addEventListener("click", () => { input.value = c.dataset.url; form.requestSubmit(); }));

const STEPS = ["Fetching layout…", "Analyzing design…", "Writing clean HTML & CSS…"];
let stepTimer = null;
const stepEls = document.querySelectorAll("#statusSteps li");
const btnLabel = $("generateLabel");
function paintStep(i) {
  statusText.textContent = STEPS[i];
  stepEls.forEach((el, j) => {
    el.classList.toggle("active", j === i);
    el.classList.toggle("done", j < i);
  });
}
function setLoading(on) {
  btn.disabled = on;
  if (btnLabel) btnLabel.textContent = on ? "Generating…" : "Generate Clean Code";
  statusBox.hidden = !on;
  clearInterval(stepTimer);
  if (on) {
    let i = 0; paintStep(0);
    stepTimer = setInterval(() => { i = Math.min(i + 1, STEPS.length - 1); paintStep(i); }, 4500);
  }
}
function showError(msg) { errorBox.textContent = msg; errorBox.hidden = !msg; }

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("");
  const url = input.value.trim();
  setLoading(true);
  try {
    const res = await fetch(API_BASE + "/api/recode", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("Request failed (HTTP " + res.status + ")"));
    result = data;
    renderResult(url);
  } catch (err) {
    showError(err.message || "Something went wrong. Please try another URL.");
  } finally { setLoading(false); }
});

function renderResult(url) {
  $("workspace").hidden = false;
  $("resultTitle").textContent = "Reforged: " + (result.source?.title || url);
  $("summary").textContent = result.summary || "";
  $("originalFrame").src = url;
  $("generatedFrame").srcdoc = result.combined_html;
  showTab("combined");
  $("workspace").scrollIntoView({ behavior: "smooth" });
}

// --- Responsive screen switcher ---
document.querySelectorAll(".screen-switch button").forEach(b =>
  b.addEventListener("click", () => {
    document.querySelectorAll(".screen-switch button").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    document.querySelectorAll(".frame-wrap iframe").forEach(f => f.style.width = b.dataset.w);
  }));

// --- Code tabs / copy / download ---
function codeFor(tab) {
  return tab === "html" ? result.html : tab === "css" ? result.css : result.combined_html;
}
function showTab(tab) {
  activeTab = tab;
  document.querySelectorAll(".code-tabs > button").forEach(x =>
    x.classList.toggle("active", x.dataset.tab === tab));
  const code = codeFor(tab) || "";
  const view = $("codeView");
  view.textContent = "";
  const frag = document.createDocumentFragment();
  code.replace(/\n$/, "").split("\n").forEach((line) => {
    const span = document.createElement("span");
    span.className = "ln";
    span.textContent = line || " ";
    frag.appendChild(span);
  });
  view.appendChild(frag);
  const meta = $("codeMeta");
  if (meta) meta.textContent =
    code.split("\n").length + " lines · " + (new Blob([code]).size / 1024).toFixed(1) + " KB";
}
document.querySelectorAll(".code-tabs > button").forEach(b =>
  b.addEventListener("click", () => result && showTab(b.dataset.tab)));

$("copyBtn").addEventListener("click", async () => {
  if (!result) return;
  try { await navigator.clipboard.writeText(codeFor(activeTab)); }
  catch {
    const ta = document.createElement("textarea");
    ta.value = codeFor(activeTab); document.body.appendChild(ta);
    ta.select(); document.execCommand("copy"); ta.remove();
  }
  const toast = $("toast"); toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 1800);
});

$("downloadBtn").addEventListener("click", () => {
  if (!result) return;
  const blob = new Blob([result.combined_html], { type: "text/html" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "index.html"; a.click();
  URL.revokeObjectURL(a.href);
});

// --- CTA: jump back to the URL field ---
const cta = $("ctaFocus");
if (cta) cta.addEventListener("click", () => setTimeout(() => input.focus(), 450));
