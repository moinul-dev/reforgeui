// ReforgeUI frontend.
// API: same-origin /api/recode (Cloudflare Pages Function) by default.
// Using the standalone Worker instead? Set API_BASE to its URL, e.g.
// const API_BASE = "https://reforgeui.<your-subdomain>.workers.dev";
const API_BASE = "";

const $ = (id) => document.getElementById(id);
const form = $("urlForm"), input = $("urlInput"), btn = $("generateBtn");
const statusBox = $("status"), statusText = $("statusText"), errorBox = $("error");
let result = null, activeTab = "combined";

// --- Free trial: 1 generation per session (localStorage counter) ---
const TRIAL_KEY = "reforgeui_used_count";
const FREE_LIMIT = 5;
function trialLeft() { return Math.max(0, FREE_LIMIT - (parseInt(localStorage.getItem(TRIAL_KEY) || "0", 10) || 0)); }
function renderTrial() {
  const left = trialLeft();
  $("trialPill").textContent = left
    ? left + " free generation" + (left > 1 ? "s" : "") + " left · no card required"
    : "Free generations used · thanks for trying ReforgeUI";
}
renderTrial();

document.querySelectorAll(".chip").forEach(c =>
  c.addEventListener("click", () => { input.value = c.dataset.url; form.requestSubmit(); }));

const STEPS = ["Fetching layout…", "Analyzing design…", "Writing clean HTML & CSS…"];
let stepTimer = null;
function setLoading(on) {
  btn.disabled = on;
  statusBox.hidden = !on;
  clearInterval(stepTimer);
  if (on) {
    let i = 0; statusText.textContent = STEPS[0];
    stepTimer = setInterval(() => { i = Math.min(i + 1, STEPS.length - 1); statusText.textContent = STEPS[i]; }, 4500);
  }
}
function showError(msg) { errorBox.textContent = msg; errorBox.hidden = !msg; }

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("");
  if (!trialLeft()) {
    setLoading(false); showError("Your free generations are used. Clear site data or come back later to try again.");
    return;
  }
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
    localStorage.setItem(TRIAL_KEY, String(FREE_LIMIT - trialLeft() + 1)); renderTrial();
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
  $("codeView").textContent = codeFor(tab);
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
