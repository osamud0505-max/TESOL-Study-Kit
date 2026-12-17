"use strict";
const MODULES = [
  ["Teaching Grammar", "#a9c4f5"], ["Teaching Vocabulary", "#a8dcc0"], ["Teaching Reading", "#f7c59f"], ["Teaching Writing", "#d6e8a4"], ["Teaching Speaking", "#b8e0f0"], ["Teaching Listening", "#d9d2f7"], ["The Four Skills", "#f9e0b0"],
  ["Phonology & Pronunciation", "#cdb4f0"], ["Preparing for Lessons", "#f2dc8d"], ["Classroom Management", "#f4b6cf"],
  ["Assessment", "#f3a9a3"], ["Learner Needs", "#9fdcdc"], ["General", "#c9cbd6"]];
const MCOL = Object.fromEntries(MODULES);
const mcol = m => MCOL[m] || "#c9cbd6";
const CONF = { new: "New", shaky: "Shaky", okay: "Okay", solid: "Solid" };
const FIELDS = [["easy", "In plain words", "f-easy"], ["hook", "Memory trick", "f-hook"], ["definition", "Course definition", "f-def"], ["example", "Examples", "f-ex"], ["tip", "Teaching tip", "f-tip"], ["watch", "Watch out", "f-watch"]];
const view = document.getElementById("view");
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Note text: lines containing "|" become a table (first such line = header row); other lines become paragraphs.
const fmt = text => {
  const lines = String(text ?? "").split("\n").map(l => l.trim()).filter(Boolean);
  let out = "", rows = [];
  const flush = () => {
    if (!rows.length) return;
    const cells = rows.map(r => r.split("|").map(c => c.trim()));
    // Wide tables (4+ columns or long sentences) turn into stacked mini-cards on phones, so nothing gets cut off.
    const wide = cells[0].length >= 4 || cells.some(r => r.some(c => c.length > 28));
    out += `<div class="vtable-wrap"><table class="vtable${wide ? " stack" : ""}"><thead><tr>${cells[0].map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${cells.slice(1).map(r => `<tr>${r.map((c, i) => `<td data-label="${esc(cells[0][i] || "")}">${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    rows = [];
  };
  for (const l of lines) { if (l.includes("|")) rows.push(l); else { flush(); out += `<p>${esc(l)}</p>`; } }
  flush();
  return out;
};
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const CHEV = `<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`;

// ---------- per-device preferences ----------
let ui = { module: "All", search: "", cardModule: "All", cardFilter: "all", quizModule: "All", quizScope: "all", size: "m", calm: "0", open: {} };
try { Object.assign(ui, JSON.parse(localStorage.getItem("tesol-kit-ui") || "{}")); } catch (e) {}
const saveUi = () => { try { localStorage.setItem("tesol-kit-ui", JSON.stringify(ui)); } catch (e) {} };
function applyPrefs() { document.documentElement.dataset.size = ui.size; document.documentElement.dataset.calm = ui.calm; }
applyPrefs();
const calm = () => ui.calm === "1" || matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- data ----------
let db = null, notesCol = null, statsRef = null;
let notes = [], loadState = "loading";
let stats = { xp: 0, streak: 0, lastDay: "" }, statsTimer = null;

// ---------- storage ----------
// Lesson notes come from notes.json in the repository (Claude adds new lessons there).
// Everything you change on this phone (confidence, edits, your own notes, XP) is saved on the phone,
// layered on top of notes.json, so new lessons arrive without wiping your progress.
const DATA_KEY = "tesol-kit-data";
function makeLocalDb() {
  let base = [], startStats = null;
  const local = { edits: {}, added: {}, deleted: [], stats: null };
  try { Object.assign(local, JSON.parse(localStorage.getItem(DATA_KEY) || "{}")); } catch (e) {}
  const save = () => {
    try { localStorage.setItem(DATA_KEY, JSON.stringify(local)); }
    catch (e) { throw Object.assign(new Error("Storage full"), { code: "quota_exceeded" }); }
  };
  const noteSubs = [], statSubs = [];
  const merged = () => [
    ...base.filter(n => !local.deleted.includes(n.id)).map(n => ({ ...n, ...(local.edits[n.id] || {}) })),
    ...Object.values(local.added),
  ];
  const emitNotes = () => {
    const list = merged();
    noteSubs.forEach(s => s.ok({ docs: list.map(n => ({ id: n.id, data: () => { const { id, ...rest } = n; return rest; } })), metadata: { fromCache: false } }));
  };
  const curStats = () => local.stats || startStats;
  const emitStats = () => { const s = curStats(); statSubs.forEach(f => f({ exists: !!s, data: () => ({ ...s }) })); };
  async function load() {
    try {
      const r = await fetch("notes.json", { cache: "no-cache" });
      if (!r.ok) throw new Error("notes.json " + r.status);
      const j = await r.json();
      base = j.notes || []; startStats = j.startStats || null;
      emitNotes(); emitStats();
    } catch (e) { noteSubs.forEach(s => s.err && s.err(e)); }
  }
  const baseOf = id => base.find(n => n.id === id);
  // Keep only the fields that differ from notes.json, so later fixes to a lesson still show up.
  function write(id, fields) {
    const b = baseOf(id);
    if (local.added[id] || !b) local.added[id] = { ...(local.added[id] || {}), ...fields, id };
    else {
      const e = { ...(local.edits[id] || {}) };
      for (const [k, v] of Object.entries(fields)) { if (k === "updated") continue; if (b[k] === v) delete e[k]; else e[k] = v; }
      if (Object.keys(e).length) local.edits[id] = e; else delete local.edits[id];
    }
    save(); emitNotes();
  }
  const newId = () => "my-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const ref = id => ({
    id,
    update: async p => write(id, p),
    set: async d => write(id, d),
    delete: async () => {
      if (local.added[id]) delete local.added[id];
      else { delete local.edits[id]; if (!local.deleted.includes(id)) local.deleted.push(id); }
      save(); emitNotes();
    },
  });
  const notesCol = {
    onSnapshot(ok, err) { noteSubs.push({ ok, err }); load(); return () => {}; },
    doc: id => ref(id || newId()),
    add: async d => { const r = ref(newId()); await r.set(d); return r; },
  };
  const statsRef = {
    onSnapshot(ok) { statSubs.push(ok); return () => {}; },
    set: async s => { local.stats = { xp: s.xp || 0, streak: s.streak || 0, lastDay: s.lastDay || "" }; save(); },
  };
  // New lessons pushed to the repository show up when you come back to the app.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") load(); });
  return { collection: () => notesCol, doc: () => statsRef };
}

async function start() {
  render();
  db = makeLocalDb();
  if (!db) { loadState = "offline"; render(); return; }
  notesCol = db.collection("notes");
  statsRef = db.doc("stats/progress");
  const timer = setTimeout(() => { if (loadState === "loading") { loadState = "slow"; render(); } }, 10000);
  notesCol.onSnapshot(snap => {
    notes = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (!snap.metadata.fromCache) clearTimeout(timer);
    if (loadState !== "ready") loadState = "ready";
    softRender();
  }, () => { clearTimeout(timer); loadState = "error"; render(); });
  statsRef.onSnapshot(s => { if (s.exists && !statsTimer) { stats = { ...stats, ...s.data() }; paintXP(); if (route() === "home") render(); } }, () => {});
}
async function setConfidence(id, conf) { if (!notesCol) return; try { await notesCol.doc(id).update({ confidence: conf, updated: Date.now() }); } catch (e) {} }

const dayStr = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function addXP(n, x, y) {
  const today = dayStr(new Date()), yest = dayStr(new Date(Date.now() - 864e5));
  if (stats.lastDay !== today) { stats.streak = stats.lastDay === yest ? (stats.streak || 0) + 1 : 1; stats.lastDay = today; }
  stats.xp = (stats.xp || 0) + n;
  paintXP();
  if (x != null && !calm()) { const p = document.createElement("div"); p.className = "pop"; p.textContent = `+${n} XP`; p.style.left = x + "px"; p.style.top = y + "px"; document.body.appendChild(p); setTimeout(() => p.remove(), 1000); }
  clearTimeout(statsTimer);
  statsTimer = setTimeout(async () => { statsTimer = null; if (statsRef) try { await statsRef.set({ ...stats }); } catch (e) {} }, 1500);
}
// Save XP straight away when the app is closed or sent to the background.
const flushStats = () => { if (statsTimer) { clearTimeout(statsTimer); statsTimer = null; if (statsRef) statsRef.set({ ...stats }).catch(() => {}); } };
addEventListener("pagehide", flushStats);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushStats(); });
const level = () => Math.floor((stats.xp || 0) / 100) + 1;
function paintXP() { $("xp-chip").textContent = `★ ${stats.xp || 0} XP`; }
function confetti(x, y) {
  if (calm()) return;
  const cols = ["#a9c4f5", "#a8dcc0", "#f7c59f", "#cdb4f0", "#f2dc8d", "#f4b6cf"];
  for (let i = 0; i < 26; i++) {
    const c = document.createElement("i"); c.className = "confetti";
    c.style.left = x + "px"; c.style.top = y + "px"; c.style.background = cols[i % cols.length];
    c.style.setProperty("--dx", (Math.random() * 240 - 120) + "px"); c.style.setProperty("--dy", (Math.random() * 160 + 40) + "px"); c.style.setProperty("--r", (Math.random() * 720 - 360) + "deg");
    document.body.appendChild(c); setTimeout(() => c.remove(), 1200);
  }
}

// ---------- routing ----------
const ROUTES = ["home", "notes", "cards", "quiz"];
const route = () => ROUTES.includes(location.hash.slice(1)) ? location.hash.slice(1) : "home";
window.addEventListener("hashchange", () => { deck = null; quiz = null; render(); window.scrollTo({ top: 0 }); });
function statusBanner() {
  if (loadState === "offline") return `<p class="status">Your notes can't load. Check your internet connection, then close and reopen the app.</p>`;
  if (loadState === "slow") return `<p class="status">Still connecting to your notes. They'll appear as soon as it answers.</p>`;
  if (loadState === "error") return `<p class="status">Your notes couldn't load. Check your internet connection, then close and reopen the app.</p>`;
  return "";
}
// While a flashcard or quiz is mid-way, a background sync shouldn't reshuffle the screen.
function softRender() { const r = route(); if ((r === "cards" && deck && deck.length) || (r === "quiz" && quiz && !quiz.short)) return; render(); }
function render() {
  const r = route();
  ROUTES.forEach(t => { const a = $("tab-" + t); if (t === r) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  $("fab").hidden = !(r === "notes" && notesCol);
  ({ home: renderHome, notes: renderNotes, cards: renderCards, quiz: renderQuiz })[r]();
}
const moduleChips = (cur, attr) => `<div class="chips" role="group" aria-label="Module">${[["All", "var(--accent)"], ...MODULES].filter(([m]) => m === "All" || notes.some(n => n.module === m)).map(([m, c]) =>
  `<button type="button" class="chip" style="--m:${c}" data-${attr}="${esc(m)}" aria-pressed="${m === cur}">${m === "All" ? "All modules" : esc(m)}</button>`).join("")}</div>`;

// ---------- home ----------
function renderHome() {
  const c = { solid: 0, okay: 0, shaky: 0, new: 0 };
  notes.forEach(n => c[n.confidence || "new"]++);
  const total = notes.length || 1, weak = c.shaky + c.new;
  const inLevel = (stats.xp || 0) % 100;
  const today = dayStr(new Date()), yest = dayStr(new Date(Date.now() - 864e5));
  const streak = stats.lastDay === today || stats.lastDay === yest ? stats.streak || 0 : 0;
  view.innerHTML = `
    <div><h1>Hi! Ready to study?</h1><p class="sub">Pick one thing below. Small steps count.</p></div>
    ${statusBanner()}
    <section class="hero">
      <div class="stats">
        <div class="stat"><b>${streak}</b><span>day streak</span></div>
        <div class="stat"><b>${level()}</b><span>level</span></div>
        <div class="stat"><b>${notes.length}</b><span>notes</span></div>
      </div>
      <div><div class="legend" style="justify-content:space-between"><span style="--c:var(--gold-fill)">Level ${level()}</span><span style="--c:transparent">${100 - inLevel} XP to level ${level() + 1}</span></div>
        <div class="levelbar"><i style="width:${inLevel}%"></i></div></div>
      <div><h2 style="margin-bottom:.4rem">How well you know your notes</h2>
        <div class="knowbar">${[["solid", "var(--good-fill)"], ["okay", "var(--gold-fill)"], ["shaky", "var(--bad-fill)"], ["new", "var(--accent-fill)"]].map(([k, col]) => `<i style="width:${c[k] / total * 100}%;background:${col}"></i>`).join("")}</div>
        <div class="legend" style="margin-top:.4rem"><span style="--c:var(--good-fill)">Solid ${c.solid}</span><span style="--c:var(--gold-fill)">Okay ${c.okay}</span><span style="--c:var(--bad-fill)">Shaky ${c.shaky}</span><span style="--c:var(--accent-fill)">New ${c.new}</span></div></div>
    </section>
    <div class="tiles">
      ${weak ? `<a class="tile alert" href="#cards" id="go-weak"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/></svg><b>Practise ${weak} weak ${weak === 1 ? "card" : "cards"}</b><span>New and shaky notes only</span></a>` : ""}
      <a class="tile" href="#cards" id="go-cards"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="14" height="14" rx="2"/><path d="M7 3h12a2 2 0 012 2v12"/></svg><b>Flashcards</b><span>Flip, check, earn XP</span></a>
      <a class="tile" href="#quiz"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 114 2c-1 .6-1.5 1.2-1.5 2.5"/><path d="M12 17h.01"/></svg><b>Quick quiz</b><span>10 questions, one at a time</span></a>
      <a class="tile" href="#notes"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h11l3 3v13H5z"/><path d="M9 10h7M9 14h7M9 18h4"/></svg><b>My notes</b><span>Tap a note to open it</span></a>
      <a class="tile" href="https://claude.ai/artifact/7hKWvtbhA4nr9CCZx2pMJp" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16v16H4z"/><path d="M8 9l2 2 4-4M8 16h8"/></svg><b>Mock exam</b><span>Parts of speech, exam style</span></a>
    </div>`;
  $("go-weak")?.addEventListener("click", () => { ui.cardFilter = "weak"; ui.cardModule = "All"; saveUi(); });
  $("go-cards").addEventListener("click", () => { ui.cardFilter = "all"; saveUi(); });
}

// ---------- notes ----------
function renderNotes() {
  const q = ui.search.trim().toLowerCase();
  const list = notes.filter(n => (ui.module === "All" || n.module === ui.module) &&
    (!q || [n.term, n.definition, n.example, n.tip, n.watch].some(v => String(v || "").toLowerCase().includes(q))));
  const groups = MODULES.map(([m]) => [m, list.filter(n => n.module === m).sort((a, b) => (a.order ?? 1e15) - (b.order ?? 1e15) || String(a.term).localeCompare(String(b.term)))]).filter(g => g[1].length);
  view.innerHTML = `
    <div><h1>My notes</h1><p class="sub">Tap a note to open it. Tap the coloured buttons to show one part at a time.</p></div>
    ${statusBanner()}
    <input class="search" type="search" id="n-search" placeholder="Search your notes" value="${esc(ui.search)}" aria-label="Search notes">
    ${moduleChips(ui.module, "mod")}
    ${loadState === "loading" && !notes.length ? `<div class="empty">Loading your notes…</div>` :
      !notes.length ? `<div class="empty"><b>No notes yet.</b><br>Tap <b>+ Add note</b> after each lesson.</div>` :
      !groups.length ? `<div class="empty">Nothing matches. Try another word or All modules.</div>` :
      groups.map(([m, ns]) => `<section class="group" style="--m:${mcol(m)}"><div class="group-head"><i></i><h2>${esc(m)}</h2><span class="count">${ns.length}</span></div>${ns.map(noteCard).join("")}</section>`).join("")}`;
  const s = $("n-search");
  s.addEventListener("input", () => { ui.search = s.value; saveUi(); const p = s.selectionStart; renderNotes(); const s2 = $("n-search"); s2.focus(); s2.setSelectionRange(p, p); });
  view.querySelectorAll("[data-mod]").forEach(b => b.addEventListener("click", () => { ui.module = b.dataset.mod; saveUi(); renderNotes(); }));
  view.querySelectorAll("[data-toggle]").forEach(b => b.addEventListener("click", () => { const id = b.dataset.toggle; ui.open[id] = ui.open[id] ? 0 : "all"; saveUi(); renderNotes(); }));
  view.querySelectorAll("[data-ftab]").forEach(b => b.addEventListener("click", () => { const [id, f] = b.dataset.ftab.split("|"); ui.open[id] = ui.open[id] === f ? "all" : f; saveUi(); renderNotes(); }));
  view.querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => openEditor(notes.find(n => n.id === b.dataset.edit))));
}
function noteCard(n) {
  const c = n.confidence || "new", open = ui.open[n.id];
  const fs = FIELDS.filter(([k]) => n[k]);
  const shown = open === "all" ? fs : fs.filter(([k]) => k === open);
  return `<article class="note ${open ? "open" : ""}" style="--m:${mcol(n.module)}">
    <button type="button" class="note-head" data-toggle="${esc(n.id)}" aria-expanded="${!!open}"><span class="note-term">${esc(n.term)}</span><span class="conf ${c}">${CONF[c]}</span>${CHEV}</button>
    ${open ? `<div class="note-body">
      ${fs.length > 1 ? `<div class="fieldtabs">${fs.map(([k, l, cls]) => `<button type="button" class="ftab ${cls}" data-ftab="${esc(n.id)}|${k}" aria-pressed="${open === k}">${l}</button>`).join("")}</div>` : ""}
      ${shown.map(([k, l, cls]) => `<div class="fblock ${cls}"><span class="lab">${l}</span>${fmt(n[k])}</div>`).join("")}
      <div class="note-foot">${n.source ? `<span>From: ${esc(n.source)}</span>` : ""}<span style="margin-left:auto"></span><button class="btn" data-edit="${esc(n.id)}">Edit</button></div>
    </div>` : ""}
  </article>`;
}

// ---------- editor ----------
const ed = $("editor");
$("f-module").innerHTML = MODULES.map(([m]) => `<option>${esc(m)}</option>`).join("");
let editing = null;
function openEditor(n) {
  editing = n;
  $("edit-title").textContent = n ? "Edit note" : "New note";
  $("f-term").value = n?.term || ""; $("f-module").value = n?.module || (ui.module !== "All" ? ui.module : "Teaching Grammar");
  $("f-def").value = n?.definition || ""; $("f-ex").value = n?.example || ""; $("f-tip").value = n?.tip || "";
  $("f-watch").value = n?.watch || ""; $("f-conf").value = n?.confidence || "new"; $("f-src").value = n?.source || "";
  $("edit-error").hidden = true;
  $("del-wrap").innerHTML = n ? `<button type="button" class="btn bad" id="edit-del">Delete</button>` : "";
  if (n) $("edit-del").addEventListener("click", askDelete);
  ed.hidden = false; $("f-term").focus();
}
const closeEditor = () => { ed.hidden = true; editing = null; };
function askDelete() {
  $("del-wrap").innerHTML = `<span>Delete for good?</span><button type="button" class="btn bad" id="del-yes">Yes, delete</button><button type="button" class="btn ghost" id="del-no">Keep it</button>`;
  $("del-no").addEventListener("click", () => openEditor(editing));
  $("del-yes").addEventListener("click", async () => { try { await notesCol.doc(editing.id).delete(); closeEditor(); } catch (e) { showErr("Couldn't delete. Check your connection and try again."); } });
}
function showErr(m) { $("edit-error").textContent = m; $("edit-error").hidden = false; }
$("edit-cancel").addEventListener("click", closeEditor);
$("fab").addEventListener("click", () => openEditor(null));
ed.addEventListener("click", e => { if (e.target === ed) closeEditor(); });
$("edit-form").addEventListener("submit", async e => {
  e.preventDefault();
  const term = $("f-term").value.trim();
  if (!term) { showErr("Add a term first."); return; }
  const data = { term, module: $("f-module").value, definition: $("f-def").value.trim(), example: $("f-ex").value.trim(), tip: $("f-tip").value.trim(),
    watch: $("f-watch").value.trim(), confidence: $("f-conf").value, source: $("f-src").value.trim(), order: editing?.order ?? Date.now(), added: editing?.added || dayStr(new Date()), updated: Date.now() };
  $("edit-save").disabled = true;
  try { if (editing) await notesCol.doc(editing.id).set(data); else { await notesCol.add(data); addXP(5); } closeEditor(); }
  catch (err) { showErr(err?.code === "quota_exceeded" ? "Your phone's storage for this app is full. Delete some old notes first." : "Couldn't save. Try again."); }
  finally { $("edit-save").disabled = false; }
});

// ---------- settings ----------
const st = $("settings");
function paintSettings() {
  $("size-seg").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.v === ui.size));
  $("calm-seg").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.v === ui.calm));
}
$("open-settings").addEventListener("click", () => { paintSettings(); st.hidden = false; });
$("settings-done").addEventListener("click", () => st.hidden = true);
st.addEventListener("click", e => { if (e.target === st) st.hidden = true; });
$("size-seg").addEventListener("click", e => { const v = e.target.closest("button")?.dataset.v; if (v) { ui.size = v; saveUi(); applyPrefs(); paintSettings(); } });
$("calm-seg").addEventListener("click", e => { const v = e.target.closest("button")?.dataset.v; if (v) { ui.calm = v; saveUi(); applyPrefs(); paintSettings(); } });
document.addEventListener("keydown", e => { if (e.key === "Escape") { if (!ed.hidden) closeEditor(); st.hidden = true; } });

// ---------- flashcards ----------
let deck = null, pos = 0, flipped = false, results = [], more = false;
// The card itself shows the easy-to-remember version. The course wording sits underneath, one tap away.
const CARD_FIELDS = ["easy", "hook", "example"];
function buildDeck() {
  let ns = notes.filter(n => ui.cardModule === "All" || n.module === ui.cardModule);
  if (ui.cardFilter === "weak") ns = ns.filter(n => ["new", "shaky", undefined].includes(n.confidence));
  deck = shuffle(ns.map(n => n.id)); pos = 0; flipped = false; results = [];
}
function renderCards() {
  if (loadState !== "loading" && (!deck || !deck.length)) buildDeck();
  const d = deck || [];
  const cur = notes.find(n => n.id === d[pos]);
  const finished = d.length && pos >= d.length;
  const got = results.filter(r => r).length;
  view.innerHTML = `
    <div><h1>Flashcards</h1><p class="sub">Tap the card to flip it. Be honest, it helps you more!</p></div>
    ${statusBanner()}
    ${moduleChips(ui.cardModule, "cmod")}
    <div class="seg" style="max-width:420px"><button type="button" data-cf="all" aria-pressed="${ui.cardFilter === "all"}">All cards</button><button type="button" data-cf="weak" aria-pressed="${ui.cardFilter === "weak"}">Only new + shaky</button></div>
    ${!deck ? `<div class="empty">Loading your cards…</div>` :
      !d.length ? `<div class="empty">${notes.length ? "No cards here. Try All cards or another module." : "Add some notes first and they'll turn into flashcards."}</div>` :
      finished ? `<div class="done"><span class="big">Deck done!</span>${ring(got, d.length)}<p style="margin:0">You knew <b>${got}</b> of ${d.length}. ${got === d.length ? "Perfect round!" : "The shaky ones are saved so you can practise them next."}</p>
        <div class="row-btns"><button class="btn primary big" id="c-again-all">Go again</button>${got < d.length ? `<button class="btn big" id="c-weak">Practise the shaky ones</button>` : ""}</div></div>` :
      !cur ? `<div class="empty">That card was deleted. <button class="btn" id="c-skip">Next card</button></div>` : `
      <div class="stage">
        <div class="dots" aria-label="Card ${pos + 1} of ${d.length}">${d.map((_, i) => `<i class="${i < pos ? (results[i] ? "g" : "b") : i === pos ? "c" : ""}"></i>`).join("")}</div>
        <div class="cardwrap"><button type="button" class="flash ${flipped ? "flipped" : ""}" id="flash" aria-label="${flipped ? "Show the front" : "Flip to see the answer"}" style="--m:${mcol(cur.module)}">
          <div class="face" aria-hidden="${flipped}"><span class="k">${esc(cur.module)}</span>${cur.emoji ? `<span class="front-emoji" aria-hidden="true">${esc(cur.emoji)}</span>` : ""}<span class="front-term">${esc(cur.term)}</span><span class="tap">Can you say what it means? Tap to check</span></div>
          <div class="face back" aria-hidden="${!flipped}"><span class="k">${esc(cur.term)}</span>${(() => { const front = FIELDS.filter(([k]) => cur[k] && (CARD_FIELDS.includes(k) || !(cur.easy || cur.hook))); return front.map(([k, l, cls]) => `<div class="fblock ${cls}"><span class="lab">${l}</span>${fmt(cur[k])}</div>`).join("") || `<p>No details yet. Edit this note to add some.</p>`; })()}</div>
        </button></div>
        ${flipped && (cur.easy || cur.hook) ? (() => { const rest = FIELDS.filter(([k]) => cur[k] && !CARD_FIELDS.includes(k)); return rest.length ? `<div class="more-wrap"><button type="button" class="btn" id="c-more" aria-expanded="${more}">${more ? "Hide the course wording" : "See the course wording"}</button>${more ? rest.map(([k, l, cls]) => `<div class="fblock ${cls}"><span class="lab">${l}</span>${fmt(cur[k])}</div>`).join("") : ""}</div>` : ""; })() : ""}
        ${flipped ? `<div class="flash-actions"><button class="btn bad big" id="c-shaky">Still shaky</button><button class="btn good big" id="c-got">I knew it!</button></div>` : `<div class="flash-actions"><button class="btn primary big" style="grid-column:1/-1" id="c-flip">Show answer</button></div>`}
      </div>`}`;
  view.querySelectorAll("[data-cmod]").forEach(b => b.addEventListener("click", () => { ui.cardModule = b.dataset.cmod; saveUi(); buildDeck(); renderCards(); }));
  view.querySelectorAll("[data-cf]").forEach(b => b.addEventListener("click", () => { ui.cardFilter = b.dataset.cf; saveUi(); buildDeck(); renderCards(); }));
  $("c-skip")?.addEventListener("click", () => { pos++; flipped = false; renderCards(); });
  $("c-more")?.addEventListener("click", () => { more = !more; renderCards(); });
  const flip = () => { flipped = !flipped; const f = $("flash"); if (f && !calm()) { f.classList.toggle("flipped", flipped); setTimeout(renderCards, 420); } else renderCards(); };
  $("flash")?.addEventListener("click", flip);
  $("c-flip")?.addEventListener("click", flip);
  $("c-shaky")?.addEventListener("click", e => grade(cur, false, e));
  $("c-got")?.addEventListener("click", e => grade(cur, true, e));
  $("c-again-all")?.addEventListener("click", () => { buildDeck(); renderCards(); });
  $("c-weak")?.addEventListener("click", () => { ui.cardFilter = "weak"; saveUi(); buildDeck(); renderCards(); });
  if (finished && !deck.celebrated) { deck.celebrated = true; addXP(10); if (got === d.length) confetti(innerWidth / 2, innerHeight / 3); }
}
function grade(n, ok, e) {
  const c = n.confidence || "new";
  const nc = ok ? (c === "okay" || c === "solid" ? "solid" : "okay") : "shaky";
  if (nc !== c) setConfidence(n.id, nc);
  results[pos] = ok;
  addXP(ok ? 5 : 2, e?.clientX, e?.clientY);
  if (ok) confetti(e?.clientX ?? innerWidth / 2, e?.clientY ?? innerHeight / 2);
  pos++; flipped = false; more = false; renderCards();
}
function ring(got, total) {
  const p = total ? got / total : 0, r = 58, C = 2 * Math.PI * r;
  return `<svg class="ring" viewBox="0 0 140 140" role="img" aria-label="${got} of ${total}"><circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--line)" stroke-width="14"/>
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--good-fill)" stroke-width="14" stroke-linecap="round" stroke-dasharray="${C * p} ${C}" transform="rotate(-90 70 70)"/>
    <text x="70" y="78" text-anchor="middle" font-family="Bricolage Grotesque, sans-serif" font-weight="800" font-size="30" fill="var(--ink)">${got}/${total}</text></svg>`;
}
document.addEventListener("keydown", e => {
  if (route() !== "cards" || !ed.hidden || !st.hidden || ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
  const cur = deck && notes.find(n => n.id === deck[pos]);
  if (!cur) return;
  if (e.key === " " || e.key === "Enter") { if (document.activeElement?.tagName === "BUTTON" && e.key === "Enter") return; e.preventDefault(); flipped = !flipped; renderCards(); }
  else if (flipped && e.key === "1") grade(cur, false);
  else if (flipped && e.key === "2") grade(cur, true);
});

// ---------- quiz: one question at a time, from questions.json ----------
// Questions are written separately from the notes, with new sentences, so you have to apply
// what you learned rather than recognise your own wording. Each question belongs to one note.
let quiz = null, bank = null, bankState = "idle";
const SEEN_KEY = "tesol-kit-seen";
function loadBank() {
  if (bankState !== "idle") return;
  bankState = "loading";
  fetch("questions.json", { cache: "no-cache" }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(j => { bank = j.questions || []; bankState = "ok"; if (route() === "quiz") { buildQuiz(); renderQuiz(); } })
    .catch(() => { bankState = "error"; if (route() === "quiz") renderQuiz(); });
}
// "New stuff": notes from your most recent lesson day (plus the day before if it has fewer than 6 questions).
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const niceDay = d => { const [y, m, dd] = d.split("-"); return `${+dd} ${MONTHS[+m - 1]}`; };
function newestNotes() {
  const days = [...new Set(notes.map(n => n.added).filter(Boolean))].sort().reverse();
  const picked = [];
  for (const d of days) {
    picked.push(d);
    // The quiz has its own question bank now, so one lesson day is enough unless it has almost no questions.
    if (!bank || bank.filter(q => notes.some(n => n.id === q.note && picked.includes(n.added))).length >= 6) break;
  }
  return { list: notes.filter(n => picked.includes(n.added)), days: picked.reverse() };
}
function quizPool() {
  return ui.quizScope === "new" ? newestNotes().list : notes.filter(n => ui.quizModule === "All" || n.module === ui.quizModule);
}
const qfmt = t => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
function markSeen(id) {
  try { const seen = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]"); if (!seen.includes(id)) { seen.push(id); localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } } catch (e) {}
}
function buildQuiz() {
  if (bankState !== "ok") { quiz = null; loadBank(); return; }
  const byId = Object.fromEntries(notes.map(n => [n.id, n]));
  const poolIds = new Set(quizPool().map(n => n.id));
  const avail = bank.filter(q => poolIds.has(q.note) && byId[q.note]);
  if (avail.length < 4) { quiz = { short: true }; return; }
  // Questions you've already had come back only once you've seen every question in this set.
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]"); } catch (e) {}
  let fresh = avail.filter(q => !seen.includes(q.id));
  const take = [];
  // Spread the questions across topics: one per note first, then fill up.
  const fill = list => {
    const usedNotes = new Set(take.map(q => q.note));
    for (const q of shuffle(list)) { if (take.length >= 10) break; if (!usedNotes.has(q.note) && !take.includes(q)) { take.push(q); usedNotes.add(q.note); } }
    for (const q of shuffle(list)) { if (take.length >= 10) break; if (!take.includes(q)) take.push(q); }
  };
  fill(fresh);
  if (take.length < 10) {
    // Everything here has been seen: start a new round for this set.
    const ids = new Set(avail.map(q => q.id));
    seen = seen.filter(id => !ids.has(id));
    fill(avail);
  }
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch (e) {}
  quiz = { short: false, i: 0, picks: [], qs: shuffle(take).map(q => {
    const o = shuffle([q.answer, ...q.wrong]);
    return { qid: q.id, id: q.note, term: byId[q.note].term, module: byId[q.note].module, q: q.q, o, a: o.indexOf(q.answer), answer: q.answer, why: q.why };
  }) };
}
function renderQuiz() {
  if (loadState !== "loading" && (!quiz || quiz.short)) buildQuiz();
  const fresh = newestNotes();
  const scope = `<div class="seg" style="max-width:460px"><button type="button" data-qs="all" aria-pressed="${ui.quizScope !== "new"}">Everything</button><button type="button" data-qs="new" aria-pressed="${ui.quizScope === "new"}">New stuff ✨</button></div>`;
  const scopeInfo = ui.quizScope === "new"
    ? (fresh.list.length ? `<div class="fblock f-ex"><span class="lab">Your newest lesson${fresh.days.length > 1 ? "s" : ""}: ${fresh.days.map(niceDay).join(" and ")}</span><p>${fresh.list.map(n => esc(n.term)).join(", ")}</p></div>` : "")
    : moduleChips(ui.quizModule, "qmod");
  const head = `<div><h1>Quick quiz</h1><p class="sub">New sentences to test what you learned. Your notes won't give you the answer.</p></div>${statusBanner()}${scope}${scopeInfo}`;
  const bind = () => {
    view.querySelectorAll("[data-qmod]").forEach(b => b.addEventListener("click", () => { ui.quizModule = b.dataset.qmod; saveUi(); buildQuiz(); renderQuiz(); }));
    view.querySelectorAll("[data-qs]").forEach(b => b.addEventListener("click", () => { ui.quizScope = b.dataset.qs; saveUi(); buildQuiz(); renderQuiz(); }));
  };
  if (bankState === "error") { view.innerHTML = head + `<div class="empty">Couldn't load the questions. Check your internet and open the Quiz again.</div>`; bind(); bankState = "idle"; return; }
  if (!quiz) { view.innerHTML = head + `<div class="empty">Loading…</div>`; bind(); return; }
  if (quiz.short) { view.innerHTML = head + `<div class="empty">There aren't enough questions for this module yet. Pick All modules.</div>`; bind(); return; }
  const { qs, i, picks } = quiz, total = qs.length;
  const right = picks.filter((p, k) => p === qs[k].a).length;
  const dots = `<div class="dots">${qs.map((q, k) => `<i class="${k < picks.length ? (picks[k] === q.a ? "g" : "b") : k === i ? "c" : ""}"></i>`).join("")}</div>`;
  if (i >= total) {
    const missed = qs.filter((q, k) => picks[k] !== q.a);
    view.innerHTML = head + `<div class="done"><span class="big">${right === total ? "Perfect score!" : right >= total * .8 ? "Great job!" : "Quiz done!"}</span>${ring(right, total)}
      <p style="margin:0">You got <b>${right}</b> of ${total} right.</p>
      ${missed.length ? `<div style="text-align:left;width:100%;display:grid;gap:.4rem"><h2>Go over these</h2>${missed.map(q => `<div class="fblock f-tip"><span class="lab">${esc(q.term)}</span><p>${qfmt(q.q)}</p><p><b>Answer:</b> ${esc(q.answer)}</p><p>${esc(q.why)}</p></div>`).join("")}</div>` : ""}
      <div class="row-btns"><button class="btn primary big" id="q-new">New quiz</button>${missed.length ? `<button class="btn big" id="q-cards">Flashcards for these</button>` : ""}</div></div>`;
    bind();
    if (!quiz.celebrated) { quiz.celebrated = true; addXP(15); if (right === total) confetti(innerWidth / 2, innerHeight / 3); }
    $("q-new").addEventListener("click", () => { buildQuiz(); renderQuiz(); window.scrollTo({ top: 0 }); });
    $("q-cards")?.addEventListener("click", () => { missed.forEach(q => setConfidence(q.id, "shaky")); ui.cardFilter = "weak"; ui.cardModule = "All"; saveUi(); location.hash = "cards"; });
    return;
  }
  const q = qs[i], answered = picks.length > i, pick = picks[i];
  view.innerHTML = head + dots + `
    <div class="qcard ${answered && pick !== q.a ? "shake" : ""}">
      <span class="ask fblock f-def" style="padding:.3rem .8rem;border-left:0;justify-self:start"><span class="lab" style="margin:0">Question ${i + 1} of ${total}</span></span>
      <p class="qtext">${qfmt(q.q)}</p>
      <div class="qopts">${q.o.map((t, j) => `<button type="button" class="qopt ${answered ? (j === q.a ? "right" : j === pick ? "wrong" : "") : ""}" data-j="${j}" ${answered ? "disabled" : ""}><span class="let">${"ABCD"[j]}</span>${esc(t)}</button>`).join("")}</div>
      ${answered ? (pick === q.a
        ? `<div class="feedback ok"><span class="grow">Yes! That's right. ${esc(q.why)}</span><button class="btn good" id="q-next">${i + 1 < total ? "Next question" : "See my score"}</button></div>`
        : `<div class="feedback no"><span class="grow">Not this time. The answer is <b>${esc(q.answer)}</b>. ${esc(q.why)}<br><small>Topic: ${esc(q.term)}</small></span><button class="btn primary" id="q-next">${i + 1 < total ? "Next question" : "See my score"}</button></div>`) : ""}
    </div>`;
  bind();
  view.querySelectorAll(".qopt").forEach(b => b.addEventListener("click", e => {
    const j = +b.dataset.j; quiz.picks[i] = j;
    markSeen(q.qid);
    if (j === q.a) { addXP(10, e.clientX, e.clientY); confetti(e.clientX, e.clientY); } else { addXP(1); setConfidence(q.id, "shaky"); }
    renderQuiz(); $("q-next")?.focus();
  }));
  $("q-next")?.addEventListener("click", () => { quiz.i++; renderQuiz(); });
}

paintXP();
start();

if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
