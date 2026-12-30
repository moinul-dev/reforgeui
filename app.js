// Reforge Anything frontend.
// API: same-origin POST /api/recode with action study | build | refine.
// Flow: Study -> Blueprint (editable) -> Build -> Check, then Refine freely.
// No generation limit, no sign-up: recent builds live in localStorage only.
"use strict";

const API_BASE = "";
const HISTORY_KEY = "reforge-anything-history-v1";
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const OUTPUT_LABELS = { website: "Website", app: "Web App", game: "Browser Game" };

const $ = (id) => document.getElementById(id);
const els = {
  stepper: $("stepper"), status: $("status"), statusText: $("statusText"), error: $("error"),
  urlInput: $("urlInput"), ideaInput: $("ideaInput"),
  fileInput: $("fileInput"), dropzone: $("dropzone"), dropEmpty: $("dropEmpty"),
  dropPreview: $("dropPreview"), shotPreview: $("shotPreview"),
  shotName: $("shotName"), shotSize: $("shotSize"),
  studyBtn: $("studyBtn"), studyLabel: $("studyLabel"),
  blueprintPanel: $("blueprintPanel"), blueprintSource: $("blueprintSource"),
  bpTitle: $("bpTitle"), bpSummary: $("bpSummary"), bpSections: $("bpSections"),
  bpFeatures: $("bpFeatures"), bpPalette: $("bpPalette"), bpTypography: $("bpTypography"),
  bpInteractions: $("bpInteractions"), bpNotes: $("bpNotes"), bpText: $("bpText"),
  buildBtn: $("buildBtn"), buildLabel: $("buildLabel"), restudyBtn: $("restudyBtn"),
  workspace: $("workspace"), resultTitle: $("resultTitle"), resultKind: $("resultKind"),
  summary: $("summary"), originalFrame: $("originalFrame"), generatedFrame: $("generatedFrame"),
  sourceShot: $("sourceShot"), sourceText: $("sourceText"),
  sourcePaneTitle: $("sourcePaneTitle"), sourceNote: $("sourceNote"),
  scoreNum: $("scoreNum"), ringValue: $("ringValue"), scoreRingWrap: $("scoreRingWrap"),
  checkList: $("checkList"),
  matchBtn: $("matchBtn"), beautifyBtn: $("beautifyBtn"),
  refineInput: $("refineInput"), refineBtn: $("refineBtn"), refineLabel: $("refineLabel"),
  codeView: $("codeView"), codeMeta: $("codeMeta"),
  copyBtn: $("copyBtn"), downloadBtn: $("downloadBtn"),
  historyEmpty: $("historyEmpty"), historyList: $("historyList"),
  toast: $("toast"), themeToggle: $("themeToggle"), themeState: $("themeState"),
  animToggle: $("animToggle"), animState: $("animState"), ctaFocus: $("ctaFocus"),
};

const state = {
  inputType: "url",
  outputType: "website",
  image: null,            // { mimeType, data (base64), dataUrl, name, size }
  blueprint: null,        // last blueprint object from Study
  source: null,           // { title, url? } from Study
  sourceSnapshot: null,   // { kind, url?, idea?, imageDataUrl? } for the source pane
  result: null,           // { title, summary, html, css, js, combined_html, check }
  activeTab: "combined",
  busy: false,
};

/* ---------------- helpers ---------------- */
function animationsOn() { return document.documentElement.dataset.anim !== "off"; }
function scrollToEl(el) {
  el.scrollIntoView({ behavior: animationsOn() ? "smooth" : "auto", block: "start" });
}
let toastTimer = null;
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2200);
}
function showError(msg) {
  els.error.textContent = msg || "";
  els.error.hidden = !msg;
  if (msg) els.error.scrollIntoView({ behavior: animationsOn() ? "smooth" : "auto", block: "nearest" });
}
function textOf(item) {
  if (item == null) return "";
  if (typeof item === "string") return item;
  if (typeof item === "object") {
    const main = item.title || item.name || item.label || item.text || item.value || "";
    const extra = item.description || item.detail || item.notes || "";
    const hex = item.hex || item.color || "";
    return [main, hex && hex !== main ? hex : "", extra].filter(Boolean).join(main && extra ? " — " : " ");
  }
  return String(item);
}
function asList(v) {
  if (Array.isArray(v)) return v.map(textOf).map((s) => s.trim()).filter(Boolean);
  if (typeof v === "string" && v.trim()) return v.split(/\n|;/).map((s) => s.trim()).filter(Boolean);
  return [];
}
function formatBytes(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / 1024 / 1024).toFixed(2) + " MB";
}

/* Stepper: doneCount steps stamped done, activeIndex (0-3) highlighted, -1 = none */
function setSteps(doneCount, activeIndex) {
  [...els.stepper.children].forEach((li, i) => {
    li.classList.toggle("done", i < doneCount);
    li.classList.toggle("active", i === activeIndex);
    if (i === activeIndex) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  });
}

/* Loading: disable every action button (theme/animations stay usable),
   guard against double-submit via state.busy. */
const BUSY_LABELS = [
  [els.studyBtn, els.studyLabel, "Study it"],
  [els.buildBtn, els.buildLabel, "Approve & Build"],
  [els.refineBtn, els.refineLabel, "Refine"],
];
function setBusy(on, statusMsg) {
  state.busy = on;
  document.querySelectorAll("button:not(#themeToggle):not(#animToggle)")
    .forEach((b) => { b.disabled = on; });
  els.status.hidden = !on;
  if (on && statusMsg) els.statusText.textContent = statusMsg;
  if (!on) BUSY_LABELS.forEach(([, label, text]) => { label.textContent = text; });
}

async function api(payload) {
  let res;
  try {
    res = await fetch(API_BASE + "/api/recode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    throw new Error("Could not reach the forge. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("Request failed (HTTP " + res.status + "). Please try again."));
  return data;
}

/* ---------------- theme + animations toggles ---------------- */
function paintTheme() {
  const dark = document.documentElement.dataset.theme === "dark";
  els.themeState.textContent = dark ? "Light" : "Dark";
  els.themeToggle.setAttribute("aria-pressed", dark ? "true" : "false");
}
els.themeToggle.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("theme", next); } catch (e) { /* private mode */ }
  paintTheme();
});
function paintAnim() {
  const on = animationsOn();
  els.animState.textContent = on ? "On" : "Off";
  els.animToggle.setAttribute("aria-pressed", on ? "true" : "false");
}
els.animToggle.addEventListener("click", () => {
  const next = animationsOn() ? "off" : "on";
  document.documentElement.dataset.anim = next;
  try { localStorage.setItem("reforge-animations", next); } catch (e) { /* private mode */ }
  paintAnim();
  toast("Animations " + (next === "on" ? "on" : "off"));
});
paintTheme();
paintAnim();

/* ---------------- input tabs + output segmented ---------------- */
const tabBtns = [...document.querySelectorAll(".input-tabs button")];
function selectInput(type) {
  state.inputType = type;
  tabBtns.forEach((b) => {
    const active = b.dataset.input === type;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", active ? "true" : "false");
  });
  ["url", "screenshot", "idea"].forEach((t) => {
    $("panel-" + t).hidden = t !== type;
  });
}
tabBtns.forEach((b) => b.addEventListener("click", () => { showError(""); selectInput(b.dataset.input); }));

const segBtns = [...document.querySelectorAll(".output-seg button")];
function selectOutput(type) {
  state.outputType = type;
  segBtns.forEach((b) => {
    const active = b.dataset.output === type;
    b.classList.toggle("active", active);
    b.setAttribute("aria-checked", active ? "true" : "false");
  });
}
segBtns.forEach((b) => b.addEventListener("click", () => selectOutput(b.dataset.output)));

document.querySelectorAll(".example-link").forEach((b) =>
  b.addEventListener("click", () => { els.urlInput.value = b.dataset.url; els.urlInput.focus(); }));
document.querySelectorAll(".idea-chip").forEach((b) =>
  b.addEventListener("click", () => { els.ideaInput.value = b.dataset.idea; els.ideaInput.focus(); }));
els.urlInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); els.studyBtn.click(); }
});

/* ---------------- screenshot picker ---------------- */
function clearImage() {
  state.image = null;
  els.fileInput.value = "";
  els.shotPreview.removeAttribute("src");
  els.dropPreview.hidden = true;
  els.dropEmpty.hidden = false;
}
function acceptFile(file) {
  showError("");
  if (!file) return;
  if (!IMAGE_TYPES.includes(file.type)) {
    showError("That file is not a supported screenshot. Please choose a PNG, JPEG or WebP image" +
      (file.type ? " (this one is " + file.type + ")" : "") + ".");
    return;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    showError("That screenshot is " + formatBytes(file.size) + " — the limit is 3 MB. " +
      "Try a smaller or cropped screenshot.");
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => showError("Could not read that file. Please try another screenshot.");
  reader.onload = () => {
    const dataUrl = String(reader.result || "");
    const comma = dataUrl.indexOf(",");
    if (comma < 0) { showError("Could not read that file. Please try another screenshot."); return; }
    state.image = {
      mimeType: file.type,
      data: dataUrl.slice(comma + 1),
      dataUrl,
      name: file.name || "screenshot",
      size: file.size,
    };
    els.shotPreview.src = dataUrl;
    els.shotName.textContent = state.image.name;
    els.shotSize.textContent = formatBytes(file.size);
    els.dropEmpty.hidden = true;
    els.dropPreview.hidden = false;
  };
  reader.readAsDataURL(file);
}
$("pickFileBtn").addEventListener("click", () => els.fileInput.click());
els.fileInput.addEventListener("change", () => acceptFile(els.fileInput.files[0]));
$("removeShotBtn").addEventListener("click", clearImage);
["dragenter", "dragover"].forEach((ev) =>
  els.dropzone.addEventListener(ev, (e) => { e.preventDefault(); els.dropzone.classList.add("drag-over"); }));
["dragleave", "drop"].forEach((ev) =>
  els.dropzone.addEventListener(ev, (e) => { e.preventDefault(); els.dropzone.classList.remove("drag-over"); }));
els.dropzone.addEventListener("drop", (e) => {
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) acceptFile(file);
});

/* ---------------- blueprint <-> structured text ---------------- */
function blueprintToText(bp) {
  const lines = [];
  lines.push("Title: " + (bp.title || ""));
  lines.push("Summary: " + (bp.summary || ""));
  const block = (head, items) => {
    lines.push("", head + ":");
    const list = asList(items);
    if (list.length) list.forEach((i) => lines.push("- " + i));
    else lines.push("- ");
  };
  block("Sections", bp.sections);
  block("Features", bp.features);
  block("Palette", bp.palette);
  lines.push("", "Typography: " + textOf(bp.typography));
  block("Interactions", bp.interactions);
  lines.push("", "Notes: " + textOf(bp.notes));
  return lines.join("\n");
}

/* Parse the edited text back into a blueprint object. If the structure is
   gone (no recognised headings with content), keep the previous blueprint
   fields and stash the raw text in notes so nothing the user typed is lost. */
function parseBlueprintText(text, previous) {
  const prev = previous || {};
  const out = {
    title: prev.title || "", summary: prev.summary || "",
    sections: asList(prev.sections), features: asList(prev.features),
    palette: asList(prev.palette), typography: textOf(prev.typography),
    interactions: asList(prev.interactions), notes: textOf(prev.notes),
  };
  const HEADS = {
    title: "title", summary: "summary", sections: "sections", features: "features",
    palette: "palette", colours: "palette", colors: "palette",
    typography: "typography", interactions: "interactions", notes: "notes",
  };
  const found = {};
  let current = null;
  let recognised = 0;
  String(text || "").split("\n").forEach((raw) => {
    const line = raw.trim();
    const m = line.match(/^([A-Za-z ]{3,14}):\s*(.*)$/);
    if (m && HEADS[m[1].trim().toLowerCase()]) {
      current = HEADS[m[1].trim().toLowerCase()];
      recognised += 1;
      if (!found[current]) found[current] = [];
      if (m[2]) found[current].push(m[2]);
      return;
    }
    if (!current || !line) return;
    found[current].push(line.replace(/^[-•*]\s*/, ""));
  });
  const hasContent = Object.values(found).some((v) => v.some((s) => s.trim()));
  if (!recognised || !hasContent) {
    out.notes = String(text || "").trim() || out.notes;
    return out;
  }
  const join = (k) => (found[k] || []).map((s) => s.trim()).filter(Boolean).join(" ");
  const list = (k) => (found[k] || []).map((s) => s.trim()).filter(Boolean);
  if (found.title) out.title = join("title") || out.title;
  if (found.summary) out.summary = join("summary");
  if (found.sections) out.sections = list("sections");
  if (found.features) out.features = list("features");
  if (found.palette) out.palette = list("palette");
  if (found.typography) out.typography = join("typography");
  if (found.interactions) out.interactions = list("interactions");
  if (found.notes) out.notes = join("notes");
  return out;
}
function currentBlueprint() {
  const bp = parseBlueprintText(els.bpText.value, state.blueprint);
  const title = els.bpTitle.value.trim();
  if (title) bp.title = title;
  return bp;
}

/* ---------------- blueprint rendering ---------------- */
function fillList(ul, items, emptyText) {
  ul.textContent = "";
  const list = asList(items);
  if (!list.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = emptyText;
    ul.appendChild(li);
    return;
  }
  list.forEach((item) => {
    const li = document.createElement("li");
    li.textContent = item;
    ul.appendChild(li);
  });
}
function fillPalette(container, palette) {
  container.textContent = "";
  const list = asList(palette);
  if (!list.length) {
    const p = document.createElement("p");
    p.className = "bp-text empty";
    p.textContent = "No palette noted — the forge will choose one.";
    container.appendChild(p);
    return;
  }
  list.forEach((entry) => {
    const hexMatch = entry.match(/#[0-9a-fA-F]{3,8}\b/);
    const wrap = document.createElement("div");
    wrap.className = "swatch";
    const chip = document.createElement("span");
    chip.className = "swatch-chip";
    chip.style.background = hexMatch ? hexMatch[0] : "var(--panel3)";
    const label = document.createElement("span");
    label.className = "swatch-label";
    label.textContent = entry;
    wrap.append(chip, label);
    container.appendChild(wrap);
  });
}
function renderBlueprint() {
  const bp = state.blueprint || {};
  els.bpTitle.value = bp.title || "";
  els.bpSummary.textContent = bp.summary || "";
  fillList(els.bpSections, bp.sections, "No sections noted.");
  fillList(els.bpFeatures, bp.features, "No features noted.");
  fillPalette(els.bpPalette, bp.palette);
  els.bpTypography.textContent = textOf(bp.typography) || "Not specified — the forge will pick a fitting pairing.";
  fillList(els.bpInteractions, bp.interactions, "No interactions noted.");
  els.bpNotes.textContent = textOf(bp.notes) || "—";
  els.bpText.value = blueprintToText(bp);
  const src = state.source || {};
  els.blueprintSource.textContent =
    "Studied: " + (src.title || "your input") + " · Building a " + OUTPUT_LABELS[state.outputType];
  els.blueprintPanel.hidden = false;
}

/* ---------------- study / build / refine ---------------- */
function normalizeUrl(raw) {
  let u = raw.trim();
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  try {
    const parsed = new URL(u);
    if (!/^https?:$/.test(parsed.protocol) || !parsed.hostname.includes(".")) return null;
    return parsed.href;
  } catch (e) { return null; }
}

async function study() {
  if (state.busy) return;
  showError("");
  const payload = { action: "study", inputType: state.inputType, outputType: state.outputType };
  let snapshot = null;
  if (state.inputType === "url") {
    const url = normalizeUrl(els.urlInput.value);
    if (!url) {
      showError("Please paste a valid public website URL, like https://example.com.");
      els.urlInput.focus();
      return;
    }
    els.urlInput.value = url;
    payload.url = url;
    snapshot = { kind: "url", url };
  } else if (state.inputType === "screenshot") {
    if (!state.image) {
      showError("Please choose or drop a screenshot first (PNG, JPEG or WebP, up to 3 MB).");
      return;
    }
    payload.image = { mimeType: state.image.mimeType, data: state.image.data };
    snapshot = { kind: "screenshot", imageDataUrl: state.image.dataUrl };
  } else {
    const idea = els.ideaInput.value.trim();
    if (idea.length < 8) {
      showError("Tell the forge a little more about your idea — a sentence or two is perfect.");
      els.ideaInput.focus();
      return;
    }
    payload.idea = idea;
    snapshot = { kind: "idea", idea };
  }
  setSteps(0, 0);
  els.studyLabel.textContent = "Studying…";
  setBusy(true, "Studying your " + (state.inputType === "url" ? "website" : state.inputType) + "…");
  try {
    const data = await api(payload);
    if (!data.blueprint) throw new Error("The forge could not draft a blueprint from that. Please try another input.");
    state.blueprint = data.blueprint;
    state.source = data.source || {};
    state.sourceSnapshot = snapshot;
    renderBlueprint();
    setSteps(1, 1);
    toast("Blueprint ready — check it, then build");
    scrollToEl(els.blueprintPanel);
  } catch (err) {
    showError(err.message || "Studying failed. Please try again.");
    setSteps(0, 0);
  } finally {
    setBusy(false);
  }
}
els.studyBtn.addEventListener("click", study);

async function build() {
  if (state.busy || !state.blueprint) return;
  showError("");
  const blueprint = currentBlueprint();
  state.blueprint = blueprint;
  setSteps(2, 2);
  els.buildLabel.textContent = "Building…";
  setBusy(true, "Building your " + OUTPUT_LABELS[state.outputType].toLowerCase() + "…");
  try {
    const data = await api({
      action: "build",
      outputType: state.outputType,
      blueprint,
      inputType: state.inputType,
      sourceTitle: (state.source && state.source.title) || blueprint.title || "",
    });
    acceptResult(data);
    toast("Built — preview, check and code are ready");
  } catch (err) {
    showError(err.message || "Building failed. Your blueprint is safe — try again.");
    setSteps(1, 1);
  } finally {
    setBusy(false);
  }
}
els.buildBtn.addEventListener("click", build);

els.restudyBtn.addEventListener("click", () => {
  if (state.busy) return;
  els.blueprintPanel.hidden = true;
  setSteps(0, 0);
  scrollToEl($("studio"));
});

async function refine(mode, instruction) {
  if (state.busy || !state.result) return;
  if (mode === "custom" && !instruction) {
    showError("Write a short instruction first — for example “darker hero, bigger buttons”.");
    els.refineInput.focus();
    return;
  }
  showError("");
  setSteps(3, 2);
  els.refineLabel.textContent = "Refining…";
  setBusy(true, mode === "match" ? "Matching closer…"
    : mode === "beautify" ? "Making it prettier…" : "Refining to your instruction…");
  try {
    const payload = {
      action: "refine",
      outputType: state.outputType,
      blueprint: state.blueprint ? currentBlueprint() : {},
      mode,
      current: {
        html: state.result.html || "",
        css: state.result.css || "",
        js: state.result.js || "",
      },
    };
    if (mode === "custom") payload.instruction = instruction;
    const data = await api(payload);
    acceptResult(data);
    if (mode === "custom") els.refineInput.value = "";
    toast("Refined — preview, check and code updated");
  } catch (err) {
    showError(err.message || "Refining failed. Your current build is untouched — try again.");
    setSteps(4, -1);
  } finally {
    setBusy(false);
  }
}
els.matchBtn.addEventListener("click", () => refine("match"));
els.beautifyBtn.addEventListener("click", () => refine("beautify"));
els.refineBtn.addEventListener("click", () => refine("custom", els.refineInput.value.trim()));
els.refineInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); els.refineBtn.click(); }
});

/* ---------------- result rendering ---------------- */
function acceptResult(data) {
  state.result = {
    title: data.title || (state.blueprint && state.blueprint.title) || "Your reforged piece",
    summary: data.summary || "",
    html: data.html || "",
    css: data.css || "",
    js: data.js || "",
    combined_html: data.combined_html || "",
    check: data.check || null,
    pages: Array.isArray(data.pages) ? data.pages : null,
  };
  renderResult();
  saveHistory();
  setSteps(4, -1);
  scrollToEl(els.workspace);
}

function renderSourcePane() {
  const snap = state.sourceSnapshot || { kind: "history" };
  els.originalFrame.hidden = true;
  els.sourceShot.hidden = true;
  els.sourceText.hidden = true;
  if (snap.kind === "url" && snap.url) {
    els.sourcePaneTitle.textContent = "Original website";
    els.originalFrame.src = snap.url;
    els.originalFrame.hidden = false;
    els.sourceNote.textContent = "Blank? Some sites block embedding — the study still works.";
  } else if (snap.kind === "screenshot" && snap.imageDataUrl) {
    els.sourcePaneTitle.textContent = "Your screenshot";
    els.sourceShot.src = snap.imageDataUrl;
    els.sourceShot.hidden = false;
    els.sourceNote.textContent = "The screenshot you studied from. It was sent only for generation and is not stored.";
  } else if (snap.kind === "idea" && snap.idea) {
    els.sourcePaneTitle.textContent = "Your idea";
    els.sourceText.textContent = snap.idea;
    els.sourceText.hidden = false;
    els.sourceNote.textContent = "Forged from words alone — refine it until it matches the picture in your head.";
  } else {
    els.sourcePaneTitle.textContent = "From your workbench";
    els.sourceText.textContent = "Restored from your local history. The original input is not kept — only the finished build.";
    els.sourceText.hidden = false;
    els.sourceNote.textContent = "Saved in this browser only.";
  }
}

function renderCheck(check) {
  els.checkList.textContent = "";
  const score = check && typeof check.score === "number"
    ? Math.max(0, Math.min(100, Math.round(check.score))) : null;
  els.scoreNum.textContent = score === null ? "–" : String(score);
  const circumference = 2 * Math.PI * 52;
  els.ringValue.style.strokeDasharray = String(circumference);
  els.ringValue.style.strokeDashoffset =
    String(circumference * (1 - (score === null ? 0 : score) / 100));
  els.scoreRingWrap.setAttribute("aria-label",
    score === null ? "Quality score unavailable" : "Quality score " + score + " out of 100");
  const items = check && Array.isArray(check.items) ? check.items : [];
  if (!items.length) {
    const li = document.createElement("li");
    li.textContent = "No check details came back with this build.";
    els.checkList.appendChild(li);
    return;
  }
  items.forEach((item) => {
    const li = document.createElement("li");
    li.className = item && item.ok ? "ok" : "not-ok";
    const mark = document.createElement("span");
    mark.className = "check-mark";
    mark.textContent = item && item.ok ? "✓" : "✕";
    mark.setAttribute("aria-hidden", "true");
    const body = document.createElement("span");
    const strong = document.createElement("strong");
    strong.textContent = (item && item.label) || "Check";
    body.appendChild(strong);
    if (item && item.detail) {
      const detail = document.createElement("span");
      detail.className = "check-detail";
      detail.textContent = " — " + item.detail;
      body.appendChild(detail);
    }
    li.append(mark, body);
    els.checkList.appendChild(li);
  });
}

function renderResult() {
  const r = state.result;
  if (!r) return;
  els.workspace.hidden = false;
  els.resultTitle.textContent = r.title;
  els.resultKind.textContent = OUTPUT_LABELS[state.outputType] || "";
  els.summary.textContent = r.summary;
  renderSourcePane();
  els.generatedFrame.srcdoc = r.combined_html;
  renderCheck(r.check);
  if (typeof renderPages === "function") renderPages();
  showTab(state.activeTab);
}

/* Preview width switcher */
document.querySelectorAll(".screen-switch button").forEach((b) =>
  b.addEventListener("click", () => {
    document.querySelectorAll(".screen-switch button").forEach((x) =>
      x.classList.toggle("active", x === b));
    [els.generatedFrame, els.originalFrame, els.sourceShot, els.sourceText]
      .forEach((el) => { el.style.width = b.dataset.w; });
  }));

/* ---------------- code tabs / copy / download ---------------- */
function codeFor(tab) {
  if (!state.result) return "";
  return tab === "html" ? state.result.html
    : tab === "css" ? state.result.css
    : tab === "js" ? state.result.js
    : state.result.combined_html;
}
function showTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".code-tabs > button").forEach((x) =>
    x.classList.toggle("active", x.dataset.tab === tab));
  const code = codeFor(tab) || "";
  els.codeView.textContent = "";
  const frag = document.createDocumentFragment();
  code.replace(/\n$/, "").split("\n").forEach((line) => {
    const span = document.createElement("span");
    span.className = "ln";
    span.textContent = line || " ";
    frag.appendChild(span);
  });
  els.codeView.appendChild(frag);
  els.codeMeta.textContent = code
    ? code.split("\n").length + " lines · " + (new Blob([code]).size / 1024).toFixed(1) + " KB"
    : "empty";
}
document.querySelectorAll(".code-tabs > button").forEach((b) =>
  b.addEventListener("click", () => { if (state.result) showTab(b.dataset.tab); }));

els.copyBtn.addEventListener("click", async () => {
  if (!state.result) return;
  const code = codeFor(state.activeTab);
  try {
    await navigator.clipboard.writeText(code);
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = code;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  toast("Copied " + state.activeTab.toUpperCase() + " code");
});
els.downloadBtn.addEventListener("click", () => {
  if (!state.result) return;
  const blob = new Blob([state.result.combined_html], { type: "text/html" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "index.html";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast("Downloading index.html");
});

/* ---------------- local history ----------------
   Builds are kept in localStorage only. If storage fills up, the oldest
   builds are dropped to make room — that is housekeeping, not a limit on
   generating: you can always build more. */
function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (e) { return []; }
}
function storeHistory(list) {
  let items = list.slice(0, 30);
  for (;;) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
      return true;
    } catch (e) {
      if (items.length <= 1) {
        try { localStorage.removeItem(HISTORY_KEY); } catch (e2) { /* ignore */ }
        return false;
      }
      items = items.slice(0, -1); // drop oldest, retry
    }
  }
}
function saveHistory() {
  const r = state.result;
  if (!r || !r.combined_html) return;
  const list = loadHistory();
  if (list[0] && list[0].combined_html === r.combined_html) { renderHistory(); return; }
  list.unshift({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    title: r.title,
    outputType: state.outputType,
    date: new Date().toISOString(),
    summary: r.summary,
    html: r.html, css: r.css, js: r.js,
    combined_html: r.combined_html,
    check: r.check,
  });
  if (!storeHistory(list)) {
    toast("Build too large for local history — download it to keep it");
  }
  renderHistory();
}
function renderHistory() {
  const list = loadHistory();
  els.historyList.textContent = "";
  els.historyEmpty.hidden = list.length > 0;
  list.forEach((entry) => {
    const li = document.createElement("li");
    li.className = "history-item";
    const kind = document.createElement("span");
    kind.className = "history-kind";
    kind.textContent = OUTPUT_LABELS[entry.outputType] || "Build";
    const main = document.createElement("div");
    main.className = "history-main";
    const title = document.createElement("div");
    title.className = "history-title";
    title.textContent = entry.title || "Untitled build";
    const date = document.createElement("div");
    date.className = "history-date";
    const d = new Date(entry.date);
    date.textContent = isNaN(d) ? "" : d.toLocaleString(undefined,
      { dateStyle: "medium", timeStyle: "short" });
    main.append(title, date);
    const actions = document.createElement("div");
    actions.className = "history-actions";
    const restore = document.createElement("button");
    restore.type = "button";
    restore.className = "btn-ghost btn-small";
    restore.textContent = "Restore";
    restore.addEventListener("click", () => restoreHistory(entry.id));
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn-ghost btn-small btn-danger";
    del.textContent = "Delete";
    del.addEventListener("click", () => {
      storeHistory(loadHistory().filter((e) => e.id !== entry.id));
      renderHistory();
      toast("Removed from your workbench");
    });
    actions.append(restore, del);
    li.append(kind, main, actions);
    els.historyList.appendChild(li);
  });
}
function restoreHistory(id) {
  if (state.busy) return;
  const entry = loadHistory().find((e) => e.id === id);
  if (!entry) { renderHistory(); return; }
  state.outputType = OUTPUT_LABELS[entry.outputType] ? entry.outputType : "website";
  selectOutput(state.outputType);
  state.sourceSnapshot = { kind: "history" };
  state.result = {
    title: entry.title || "Restored build",
    summary: entry.summary || "",
    html: entry.html || "", css: entry.css || "", js: entry.js || "",
    combined_html: entry.combined_html || "",
    check: entry.check || null,
    pages: null,
  };
  showError("");
  renderResult();
  setSteps(4, -1);
  toast("Restored “" + state.result.title + "”");
  scrollToEl(els.workspace);
}

/* ---------------- CTA ---------------- */
els.ctaFocus.addEventListener("click", () => {
  scrollToEl($("studio"));
  setTimeout(() => {
    if (state.inputType === "url") els.urlInput.focus();
    else if (state.inputType === "idea") els.ideaInput.focus();
  }, animationsOn() ? 500 : 50);
});

/* ---------------- init ---------------- */
setSteps(0, 0);
renderHistory();

/* ---------------- Pro: license, claim, gated features ----------------
   Free stays unlimited. Pro features are verified on the server
   (/api/pro) with a license key from a manually-checked payment claim.
   GitHub publish is the exception by design: it runs in this browser
   with the user's own token (sessionStorage only) after a server
   license check — the token never reaches our server. */
const LICENSE_KEY_STORAGE = "reforge-pro-license";
const GH_TOKEN_STORAGE = "reforge-gh-token";

async function proApi(payload, headers) {
  let res;
  try {
    res = await fetch(API_BASE + "/api/pro", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(headers || {}) },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("Request failed (HTTP " + res.status + ")."));
  return data;
}

function escHtml(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function getLicenseKey() {
  const input = $("licenseKey");
  const fromInput = input ? input.value.trim() : "";
  if (fromInput) return fromInput;
  try { return localStorage.getItem(LICENSE_KEY_STORAGE) || ""; } catch (e) { return ""; }
}
function setLicenseKey(key) {
  const input = $("licenseKey");
  if (input) input.value = key || "";
  try {
    if (key) localStorage.setItem(LICENSE_KEY_STORAGE, key);
    else localStorage.removeItem(LICENSE_KEY_STORAGE);
  } catch (e) { /* private mode */ }
}
function licenseStatus(msg, ok) {
  const el = $("licenseStatus");
  if (!el) return;
  el.textContent = msg;
  el.style.color = ok === true ? "var(--ok)" : ok === false ? "var(--bad)" : "";
}
async function requireLicense() {
  const key = getLicenseKey();
  if (!key) {
    licenseStatus("Paste your Pro license key above first — or get Pro for $19 / ৳999 in Pricing below. Free building stays unlimited.", false);
    scrollToEl($("proPanel"));
    throw new Error("Pro license key needed.");
  }
  return key;
}

if ($("licenseKey")) {
  try { $("licenseKey").value = localStorage.getItem(LICENSE_KEY_STORAGE) || ""; } catch (e) { /* ignore */ }
  $("licenseCheckBtn").addEventListener("click", async () => {
    const key = getLicenseKey();
    if (!key) { licenseStatus("Paste your license key first.", false); return; }
    licenseStatus("Checking with the server…");
    try {
      const data = await proApi({ action: "license-check", licenseKey: key });
      setLicenseKey(key);
      licenseStatus("Pro active ✓ License valid until " + String(data.expiresAt || "").slice(0, 10) + ".", true);
      toast("Pro license verified");
    } catch (err) {
      licenseStatus(err.message, false);
    }
  });
}

/* Multi-page build (Pro) from the blueprint panel */
if ($("multipageBtn")) $("multipageBtn").addEventListener("click", async () => {
  if (state.busy || !state.blueprint) return;
  if (state.outputType === "game") {
    showError("Multi-page projects are for websites and web apps. Switch the output type to Website or Web App, study again, then build multi-page.");
    return;
  }
  let key;
  try { key = await requireLicense(); } catch (e) { return; }
  showError("");
  const blueprint = currentBlueprint();
  state.blueprint = blueprint;
  setSteps(2, 2);
  setBusy(true, "Building your multi-page project (Pro)…");
  try {
    const data = await proApi({
      action: "multipage",
      licenseKey: key,
      outputType: state.outputType,
      blueprint,
      pageCount: parseInt($("pageCount").value, 10) || 4,
    });
    const first = data.pages && data.pages[0];
    acceptResult({
      ...data,
      html: first ? first.html : "",
      combined_html: first ? first.preview_html : "",
    });
    renderPages();
    toast("Multi-page project built — " + data.pages.length + " pages");
  } catch (err) {
    showError(err.message || "Multi-page build failed. Your blueprint is safe — try again.");
    setSteps(1, 1);
  } finally {
    setBusy(false);
  }
});

function renderPages() {
  const box = $("pagesBox");
  const list = $("pagesList");
  if (!box || !list) return;
  const pages = state.result && state.result.pages;
  box.hidden = !pages || !pages.length;
  list.textContent = "";
  if (!pages) return;
  pages.forEach((page, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-ghost btn-small" + (i === 0 ? " active" : "");
    btn.textContent = page.path;
    btn.addEventListener("click", () => {
      list.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
      els.generatedFrame.srcdoc = page.preview_html;
      state.result.html = page.html;
      state.result.combined_html = page.preview_html;
      showTab(state.activeTab);
    });
    list.appendChild(btn);
  });
}

/* Deep refine (Pro): second audit-and-fix pass on the server */
if ($("deepRefineBtn")) $("deepRefineBtn").addEventListener("click", async () => {
  if (state.busy || !state.result) return;
  let key;
  try { key = await requireLicense(); } catch (e) { return; }
  showError("");
  setSteps(3, 2);
  setBusy(true, "Deep refining — two passes through the forge (Pro)…");
  try {
    const data = await proApi({
      action: "deep-refine",
      licenseKey: key,
      outputType: state.outputType,
      blueprint: state.blueprint ? currentBlueprint() : {},
      mode: els.refineInput.value.trim() ? "custom" : "beautify",
      instruction: els.refineInput.value.trim() || undefined,
      current: {
        html: state.result.html || "",
        css: state.result.css || "",
        js: state.result.js || "",
      },
    });
    acceptResult(data);
    renderPages();
    toast("Deep refine done — preview, check and code updated");
  } catch (err) {
    showError(err.message || "Deep refine failed. Your current build is untouched.");
    setSteps(4, -1);
  } finally {
    setBusy(false);
  }
});

function downloadBlob(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* Multi-file ZIP (Pro): the server verifies the license, then zips. */
if ($("zipBtn")) $("zipBtn").addEventListener("click", async () => {
  if (!state.result) return;
  let key;
  try { key = await requireLicense(); } catch (e) { return; }
  const files = window.ReforgeGitHub.buildProjectFiles(state.result);
  try {
    const res = await fetch(API_BASE + "/api/pro", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "zip", licenseKey: key, files,
        name: window.ReforgeGitHub.slugify(state.result.title),
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || ("ZIP failed (HTTP " + res.status + ")."));
    }
    downloadBlob(await res.blob(), window.ReforgeGitHub.slugify(state.result.title) + ".zip");
    toast("Downloading multi-file ZIP");
  } catch (err) {
    licenseStatus(err.message, false);
    showError(err.message);
  }
});

/* Project export (Pro) / import (free for everyone) */
if ($("exportBtn")) $("exportBtn").addEventListener("click", async () => {
  if (!state.result) return;
  let key;
  try { key = await requireLicense(); } catch (e) { return; }
  try {
    const data = await proApi({
      action: "export",
      licenseKey: key,
      project: {
        title: state.result.title,
        summary: state.result.summary,
        outputType: state.outputType,
        blueprint: state.blueprint,
        html: state.result.html, css: state.result.css, js: state.result.js,
        pages: state.result.pages,
      },
    });
    downloadBlob(new Blob([data.content], { type: "application/json" }), data.filename || "reforge-project.json");
    toast("Project file exported — import it here anytime, free");
  } catch (err) {
    licenseStatus(err.message, false);
    showError(err.message);
  }
});

if ($("importFile")) $("importFile").addEventListener("change", () => {
  const file = $("importFile").files[0];
  $("importFile").value = "";
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => showError("Could not read that project file.");
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result || ""));
      if (data.format !== "reforge-anything-project") {
        throw new Error("That is not a Reforge Anything project file.");
      }
      state.outputType = OUTPUT_LABELS[data.outputType] ? data.outputType : "website";
      selectOutput(state.outputType);
      if (data.blueprint) state.blueprint = data.blueprint;
      state.sourceSnapshot = { kind: "history" };
      const pages = Array.isArray(data.pages) && data.pages.length
        ? data.pages.map((p) => ({
            path: p.path, title: p.title, html: p.html,
            document_html: window.ReforgeGitHub.buildProjectFiles(
              { title: p.title, html: p.html, css: data.css, js: data.js })[0].content,
            preview_html: "",
          }))
        : null;
      // Rebuild previews locally from the imported parts.
      const combined = (title, html) => "<!DOCTYPE html><html><head><meta charset=\"utf-8\">"
        + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>"
        + escHtml(title || data.title || "Imported project") + "</title><style>"
        + String(data.css || "").replace(/<\/style/gi, "<\\/style") + "</style></head><body>"
        + String(html || "") + "<script>" + String(data.js || "").replace(/<\/script/gi, "<\\/script")
        + "<\/script></body></html>";
      if (pages) pages.forEach((p) => { p.preview_html = combined(p.title, p.html); });
      state.result = {
        title: data.title || "Imported project",
        summary: data.summary || "",
        html: data.html || (pages ? pages[0].html : ""),
        css: data.css || "", js: data.js || "",
        combined_html: combined(data.title, data.html || (pages ? pages[0].html : "")),
        check: null,
        pages,
      };
      showError("");
      renderResult();
      renderPages();
      setSteps(4, -1);
      toast("Project imported — welcome back");
      scrollToEl(els.workspace);
    } catch (err) {
      showError(err.message || "Could not import that file.");
    }
  };
  reader.readAsText(file);
});

/* GitHub publish (Pro): token stays in this tab (sessionStorage),
   goes only to api.github.com. License is checked on our server first. */
if ($("ghToken")) {
  try { $("ghToken").value = sessionStorage.getItem(GH_TOKEN_STORAGE) || ""; } catch (e) { /* ignore */ }
  $("ghForgetBtn").addEventListener("click", () => {
    $("ghToken").value = "";
    try { sessionStorage.removeItem(GH_TOKEN_STORAGE); } catch (e) { /* ignore */ }
    $("ghStatus").textContent = "Token forgotten in this tab.";
  });
  $("ghPublishBtn").addEventListener("click", async () => {
    if (!state.result) return;
    const status = $("ghStatus");
    let key;
    try { key = await requireLicense(); } catch (e) { return; }
    const token = $("ghToken").value.trim();
    if (!token) {
      status.textContent = "Paste your GitHub token first — it stays in this tab only and goes only to GitHub.";
      return;
    }
    try { sessionStorage.setItem(GH_TOKEN_STORAGE, token); } catch (e) { /* ignore */ }
    const repoName = $("ghRepo").value.trim() || window.ReforgeGitHub.slugify(state.result.title);
    $("ghRepo").value = repoName;
    $("ghPublishBtn").disabled = true;
    $("ghPublishLabel").textContent = "Publishing…";
    status.textContent = "Checking your Pro license, then talking to GitHub from your browser…";
    try {
      await proApi({ action: "license-check", licenseKey: key });
      const files = window.ReforgeGitHub.buildProjectFiles(state.result);
      const out = await window.ReforgeGitHub.publishToGitHub({
        token, repoName, files,
        description: state.result.summary || "Built with Reforge Anything",
      });
      status.innerHTML = "Published ✓ Repository: <a href=\"" + escHtml(out.repoUrl)
        + "\" target=\"_blank\" rel=\"noopener\">" + escHtml(out.owner + "/" + out.repo) + "</a>"
        + (out.pagesUrl
          ? "<br>Live site (GitHub Pages): <a href=\"" + escHtml(out.pagesUrl)
            + "\" target=\"_blank\" rel=\"noopener\">" + escHtml(out.pagesUrl) + "</a>"
          : "")
        + "<br>" + escHtml(out.pagesNote);
      toast("Published to GitHub");
    } catch (err) {
      status.textContent = err.message;
    } finally {
      $("ghPublishBtn").disabled = false;
      $("ghPublishLabel").textContent = "Create repo & publish";
    }
  });
}

/* Payment methods + claim form (details come from the server env,
   never from this repo) */
let payMethods = [];
function renderPayInstructions() {
  const select = $("payMethod");
  const box = $("payInstructions");
  if (!select || !box) return;
  const method = payMethods.find((m) => m.id === select.value);
  box.textContent = method
    ? method.detail
    : "Payment details could not be loaded — email hello@moinulstudio.xyz and we will send them.";
}
if ($("payMethod")) {
  $("payMethod").addEventListener("change", renderPayInstructions);
  proApi({ action: "config" }).then((config) => {
    if (config.whatsappUrl) {
      document.querySelectorAll("[data-wa-text]").forEach((link) => {
        link.href = config.whatsappUrl + "?text=" + link.dataset.waText;
      });
    }
    payMethods = config.methods || [];
    const select = $("payMethod");
    select.textContent = "";
    payMethods.forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = m.label;
      select.appendChild(opt);
    });
    renderPayInstructions();
    if (!config.claimReady) {
      $("claimStatus").textContent =
        "Heads-up: online claim storage is being set up. If submitting fails, email your payment details to "
        + (config.supportEmail || "hello@moinulstudio.xyz") + " and we will activate Pro manually.";
    }
  }).catch(() => renderPayInstructions());
}

if ($("claimForm")) $("claimForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = $("claimForm");
  const data = Object.fromEntries(new FormData(form).entries());
  data.plan = "pro-30d";
  const status = $("claimStatus");
  if (!String(data.name || "").trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email || "")
    || !String(data.reference || "").trim()) {
    status.textContent = "Please fill in your name, a valid email, and the transaction ID after paying.";
    return;
  }
  $("claimBtn").disabled = true;
  $("claimLabel").textContent = "Sending claim…";
  status.textContent = "Sending your claim for manual checking…";
  try {
    const out = await proApi({ action: "claim", ...data });
    status.innerHTML = escHtml(out.message)
      + (out.id ? "<br><strong>Your Claim ID:</strong> <span class=\"license-key-out\">" + escHtml(out.id) + "</span>" : "");
    form.reset();
    renderPayInstructions();
    const idInput = document.querySelector("#claimStatusForm input[name=id]");
    const emailInput = document.querySelector("#claimStatusForm input[name=email]");
    if (idInput && out.id) idInput.value = out.id;
    if (emailInput) emailInput.value = data.email;
  } catch (err) {
    status.textContent = err.message;
  } finally {
    $("claimBtn").disabled = false;
    $("claimLabel").textContent = "Submit claim — Pro $19 / ৳999";
  }
});

if ($("claimStatusForm")) $("claimStatusForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData($("claimStatusForm")).entries());
  const out = $("claimStatusResult");
  out.textContent = "Checking…";
  try {
    const res = await proApi({ action: "claim-status", id: data.id, email: data.email });
    out.innerHTML = escHtml(res.message)
      + (res.licenseKey
        ? "<br><span class=\"license-key-out\">" + escHtml(res.licenseKey) + "</span>"
          + (res.expiresAt ? "<br>Valid until " + escHtml(String(res.expiresAt).slice(0, 10)) + "." : "")
        : "");
    if (res.licenseKey) {
      setLicenseKey(res.licenseKey);
      licenseStatus("Pro license saved in this browser — build something, then use the Pro tools.", true);
    }
  } catch (err) {
    out.textContent = err.message;
  }
});

/* Owner admin (unlinked #owner route; server requires ADMIN_KEY) */
function mountAdmin() {
  if ($("adminPanel")) return;
  const sec = document.createElement("section");
  sec.className = "claim-box";
  sec.id = "adminPanel";
  sec.innerHTML = `
    <div class="panel-head"><span class="stamp stamp-small">Owner</span>
    <span class="panel-head-note">Pro claims admin — key is never stored in this browser</span></div>
    <form id="adminForm" novalidate>
      <div class="claim-grid">
        <label>Admin key <input id="adminKey" type="password" autocomplete="off"></label>
      </div>
      <button type="submit" class="btn-ghost" id="adminLoadBtn">Load claims</button>
      <p class="field-note" id="adminStatus" role="status"></p>
    </form>
    <div id="adminOut"></div>`;
  document.querySelector("main").appendChild(sec);
  sec.scrollIntoView();

  const adminHeaders = () => ({ "x-admin-key": $("adminKey").value.trim() });
  async function loadClaims() {
    const status = $("adminStatus");
    status.textContent = "Loading…";
    try {
      const data = await proApi({ action: "admin-list" }, adminHeaders());
      status.textContent = data.claims.length + " claim(s) found.";
      $("adminOut").innerHTML = data.claims.map((c) => `
        <article class="admin-claim">
          <p><strong>${escHtml(c.name)}</strong> · ${escHtml(c.email)} · <strong>${escHtml(c.status)}</strong></p>
          <p>${escHtml(c.createdAt)} · ${escHtml(c.method)} · ref: ${escHtml(c.reference)} · plan: ${escHtml(c.plan)}</p>
          ${c.note ? `<p>${escHtml(c.note)}</p>` : ""}
          ${c.licenseKey ? `<p>License: <code>${escHtml(c.licenseKey)}</code> until ${escHtml(String(c.licenseExpiresAt || "").slice(0, 10))}</p>` : ""}
          <p class="pro-actions">
            <button type="button" class="btn-ghost btn-small" data-act="approve" data-id="${escHtml(c.id)}">Approve + issue key</button>
            <button type="button" class="btn-ghost btn-small" data-act="reject" data-id="${escHtml(c.id)}">Reject</button>
            <button type="button" class="btn-ghost btn-small" data-act="revoke" data-id="${escHtml(c.id)}">Revoke license</button>
          </p>
        </article>`).join("") || "<p>No claims yet.</p>";
      $("adminOut").querySelectorAll("[data-act]").forEach((btn) =>
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            if (btn.dataset.act === "revoke") {
              await proApi({ action: "admin-revoke", id: btn.dataset.id }, adminHeaders());
            } else {
              await proApi({ action: "admin-decide", id: btn.dataset.id, decision: btn.dataset.act }, adminHeaders());
            }
            await loadClaims();
          } catch (err) {
            status.textContent = err.message;
            btn.disabled = false;
          }
        }));
    } catch (err) {
      status.textContent = err.message;
    }
  }
  $("adminForm").addEventListener("submit", (e) => { e.preventDefault(); loadClaims(); });
}
if (location.hash === "#owner") mountAdmin();
window.addEventListener("hashchange", () => { if (location.hash === "#owner") mountAdmin(); });
