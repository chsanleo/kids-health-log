// Kids Health Log - web page logic.
// Author: chsanleo@gmail.com
"use strict";

// ---------------------------------------------------------------------------
// State and helpers
// ---------------------------------------------------------------------------
const RESOURCES = ["children", "measurements", "fever_readings", "vaccines", "notes", "kits", "medicines", "reminders", "dismissals",
  "treatments", "treatment_doses", "foods", "documents", "leaflets"];
const PALETTE = ["#2f6f5e", "#c0573a", "#3a64b0", "#8a5bb0", "#b08a1f", "#2c8a9a"];
const state = {
  data: { children: [], measurements: [], fever_readings: [], vaccines: [], notes: [], kits: [], medicines: [], reminders: [], dismissals: [], treatments: [], treatment_doses: [], foods: [], documents: [], leaflets: [], attachments: [] },
  who: null,
  view: "calendar",
  childId: null,          // null = all children
  month: firstOfMonth(new Date()),
  selectedDate: isoDate(new Date()),
};

// Value from config/settings.json ("settings" key), with a fallback if missing or invalid.
function setting(path, fallback) {
  let v = state.ref && state.ref.settings;
  for (const k of path.split(".")) v = v == null ? undefined : v[k];
  if (v === undefined || v === null) return fallback;
  if (typeof fallback === "number") return Number.isFinite(Number(v)) ? Number(v) : fallback;
  return v;
}

function isoDate(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function nowTime() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
// "9" -> "09:00", "9:5" -> "09:05", "905" -> "09:05", "21.30" -> "21:30"; null if not a time.
function normalizeTime(text) {
  const t = String(text || "").trim().toLowerCase();
  let m = t.match(/^(\d{1,2})(?:\s*[:.h]\s*(\d{1,2})?)?$/), h, min;
  if (m) { h = Number(m[1]); min = Number(m[2] || 0); }
  else if ((m = t.match(/^(\d{1,2})(\d{2})$/))) { h = Number(m[1]); min = Number(m[2]); }
  else return null;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}
function firstOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function parseDate(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmtNum(v, digits) { return v == null ? "" : Number(v).toFixed(digits); }
function fmtDate(s) {
  return parseDate(s).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
}
function childById(id) { return state.data.children.find((c) => c.id === id); }
function palette() { const p = setting("child_colours", PALETTE); return Array.isArray(p) && p.length ? p : PALETTE; }
function childColor(c) { const p = palette(); return c.color || p[(c.id - 1) % p.length]; }
function ageYears(child, dateStr) {
  return (parseDate(dateStr) - parseDate(child.birth_date)) / 86400000 / 365.25;
}
function ageLabel(child, dateStr) {
  const b = parseDate(child.birth_date), d = parseDate(dateStr);
  let months = (d.getFullYear() - b.getFullYear()) * 12 + (d.getMonth() - b.getMonth());
  let days = d.getDate() - b.getDate();
  if (days < 0) { months -= 1; days += new Date(d.getFullYear(), d.getMonth(), 0).getDate(); }
  if (months < 0) return "before birth";
  if (months < 24) return `${months} mo ${days} d`;
  return `${Math.floor(months / 12)} y ${months % 12} mo`;
}
function visibleChildren() {
  return state.childId == null ? state.data.children : state.data.children.filter((c) => c.id === state.childId);
}
function forVisible(list) {
  const ids = new Set(visibleChildren().map((c) => c.id));
  return list.filter((r) => ids.has(r.child_id));
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload.error || `HTTP ${res.status}`);
  return payload;
}

async function loadAll() {
  const results = await Promise.all(RESOURCES.map((r) => api("GET", `/api/${r}`)));
  RESOURCES.forEach((r, i) => { state.data[r] = results[i]; });
  state.data.attachments = await api("GET", "/api/attachments");
  if (state.childId != null && !childById(state.childId)) state.childId = null;
}

// ---------------------------------------------------------------------------
// WHO growth math (LMS method)
// ---------------------------------------------------------------------------
const MEASURE_INFO = {
  weight: { field: "weight_kg", title: "Weight for age", unit: "kg", digits: 2 },
  height: { field: "height_cm", title: "Length / height for age", unit: "cm", digits: 1 },
  head: { field: "head_cm", title: "Head circumference for age", unit: "cm", digits: 1 },
};
const CURVES = [
  { p: 3, z: -1.880794 }, { p: 15, z: -1.036433 }, { p: 50, z: 0 },
  { p: 85, z: 1.036433 }, { p: 97, z: 1.880794 },
];

function lmsAt(table, age) {
  if (!table || age < table[0][0] || age > table[table.length - 1][0]) return null;
  let lo = 0, hi = table.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (table[mid][0] <= age) lo = mid; else hi = mid; }
  const a = table[lo], b = table[hi];
  const t = b[0] === a[0] ? 0 : (age - a[0]) / (b[0] - a[0]);
  return [a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2]), a[3] + t * (b[3] - a[3])];
}
function valueAtZ(lms, z) {
  const [L, M, S] = lms;
  return Math.abs(L) < 1e-6 ? M * Math.exp(S * z) : M * Math.pow(1 + L * S * z, 1 / L);
}
function zScore(lms, x) {
  const [L, M, S] = lms;
  return Math.abs(L) < 1e-6 ? Math.log(x / M) / S : (Math.pow(x / M, L) - 1) / (L * S);
}
function normalCdf(z) {
  // Abramowitz and Stegun 7.1.26 approximation of erf, max error 1.5e-7.
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}
function percentileFor(child, measure, dateStr, value) {
  if (!state.who || value == null) return null;
  const lms = lmsAt(state.who.tables[measure][child.sex], ageYears(child, dateStr));
  if (!lms) return null;
  const z = zScore(lms, value);
  return { z, p: normalCdf(z) * 100 };
}
function fmtPct(r) {
  if (!r) return "";
  const p = r.p < 0.1 ? "<0.1" : r.p > 99.9 ? ">99.9" : r.p.toFixed(r.p < 1 || r.p > 99 ? 1 : 0);
  return `P${p} (z ${r.z >= 0 ? "+" : ""}${r.z.toFixed(2)})`;
}

// ---------------------------------------------------------------------------
// Header: child chips and tabs
// ---------------------------------------------------------------------------
function renderChips() {
  const el = document.getElementById("child-chips");
  const chips = [`<button class="chip ${state.childId == null ? "active" : ""}" data-child="">All</button>`];
  for (const c of state.data.children) {
    chips.push(`<button class="chip ${state.childId === c.id ? "active" : ""}" data-child="${c.id}">
      <span class="dot" style="background:${esc(childColor(c))}"></span>${esc(c.name)}</button>`);
  }
  el.innerHTML = chips.join("");
  el.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => {
    state.childId = b.dataset.child ? Number(b.dataset.child) : null;
    render();
  }));
}
const NAV = [
  ["Calendar", [["calendar", "Calendar"]]],
  ["Growth", [["growth", "Growth"], ["compare", "Compare"], ["timeline", "Timeline"]]],
  ["Health", [["fever", "Fever"], ["treatments", "Treatments"], ["events", "Events"], ["foods", "Foods"]]],
  ["Vaccines", [["vaccines", "Vaccines given"], ["guide", "Spain calendar"], ["travel", "Travel"]]],
  ["Home", [["medicines", "Kits"], ["leaflets", "Leaflets"], ["documents", "Documents"], ["reminders", "Reminders"]]],
  ["Report", [["report", "Report (PDF)"]]],
  ["Settings", [["settings", "Children & backup"]]],
];
function groupOf(view) { return NAV.find(([, subs]) => subs.some(([v]) => v === view)) || NAV[0]; }
function goTo(view) {
  state.view = view;
  if (view === "report") state.reportAsk = true;
  render();
  window.scrollTo(0, 0);
}
function renderNav() {
  const [groupName, subs] = groupOf(state.view);
  document.getElementById("tabs").innerHTML = NAV.map(([name]) =>
    `<button data-group="${esc(name)}" class="${name === groupName ? "active" : ""}">${esc(name)}</button>`).join("");
  const sub = document.getElementById("subtabs");
  sub.innerHTML = subs.length > 1 ? subs.map(([v, label]) => `<button data-view="${v}" class="${v === state.view ? "active" : ""}">${esc(label)}</button>`).join("") : "";
  sub.style.display = subs.length > 1 ? "" : "none";
  document.querySelectorAll("#tabs [data-group]").forEach((b) => b.onclick = () => {
    const [, items] = NAV.find(([n]) => n === b.dataset.group);
    const last = state.lastInGroup && state.lastInGroup[b.dataset.group];
    goTo(items.some(([v]) => v === last) ? last : items[0][0]);
  });
  sub.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => goTo(b.dataset.view));
  (state.lastInGroup = state.lastInGroup || {})[groupName] = state.view;
}

function render() {
  renderNav();
  renderChips();
  renderAlerts();
  const view = document.getElementById("view");
  if (!state.data.children.length && !["settings", "medicines", "leaflets", "reminders", "documents"].includes(state.view)) {
    view.innerHTML = `<div class="card"><h2>Welcome</h2>
      <p>Start by adding your children. Everything is stored only on this server.</p>
      <button class="btn primary" id="first-child">Add a child</button></div>`;
    view.querySelector("#first-child").onclick = () => openForm("children");
    return;
  }
  ({ calendar: renderCalendar, growth: renderGrowth, compare: renderCompare, timeline: renderTimeline,
     fever: renderFever, events: renderEvents, vaccines: renderVaccines, guide: renderGuide, travel: renderGuide,
     medicines: renderMedicines, reminders: renderReminders, report: renderReport, settings: renderSettings,
     treatments: renderTreatments, foods: renderFoods, documents: renderDocuments, leaflets: renderLeaflets })[state.view](view);
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------
function eventsByDate() {
  const map = {};
  const push = (d, e) => { (map[d] = map[d] || []).push(e); };
  forVisible(state.data.measurements).forEach((r) => push(r.date, { kind: "m", r, res: "measurements" }));
  forVisible(state.data.fever_readings).forEach((r) => push(r.date, { kind: "f", r, res: "fever_readings" }));
  forVisible(state.data.vaccines).forEach((r) => push(r.date, { kind: "v", r, res: "vaccines" }));
  forVisible(state.data.notes).forEach((r) => {
    const last = r.end_date && r.end_date > r.date ? r.end_date : r.date;
    for (let d = r.date, i = 0; d <= last && i < 120; d = addDays(d, 1), i++) push(d, { kind: "n", r, res: "notes" });
  });
  state.data.medicines.filter((r) => r.expiry_date).forEach((r) => push(r.expiry_date, { kind: "x", r, res: "medicines" }));
  const visibleIds = new Set(visibleChildren().map((c) => c.id));
  for (const d of state.data.treatment_doses) {
    const t = state.data.treatments.find((x) => x.id === d.treatment_id);
    if (t && visibleIds.has(t.child_id)) push(d.date, { kind: "d", r: { ...d, child_id: t.child_id, medicine: t.medicine, tdose: t.dose }, res: "treatment_doses" });
  }
  forVisible(state.data.foods).forEach((r) => push(r.date, { kind: "o", r, res: "foods" }));
  state.data.reminders.filter((r) => !r.done_at && (r.child_id == null || state.childId == null || r.child_id === state.childId))
    .forEach((r) => push(r.due_date || r.show_from, { kind: "r", r, res: "reminders" }));
  return map;
}

function renderCalendar(view) {
  const events = eventsByDate();
  const m = state.month;
  const monthName = m.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const start = new Date(m);
  start.setDate(1 - ((m.getDay() + 6) % 7));   // weeks start on Monday
  const today = isoDate(new Date());
  const dows = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(2024, 0, 1 + i);           // 2024-01-01 is a Monday
    dows.push(`<div class="cal-dow">${d.toLocaleDateString(undefined, { weekday: "short" })}</div>`);
  }
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const key = isoDate(d);
    const list = events[key] || [];
    const marks = [];
    for (const kind of ["m", "f", "v", "n", "d", "o"]) {
      const perChild = {};
      list.filter((e) => e.kind === kind).forEach((e) => { (perChild[e.r.child_id] = perChild[e.r.child_id] || []).push(e); });
      for (const [cid, items] of Object.entries(perChild)) {
        const c = childById(Number(cid));
        const label = kind === "n" ? (EVENT_ICON[items[0].r.category] || "✎") : { m: "⚖", f: "🌡", v: "💉", d: "💊", o: "🍽" }[kind];
        const sched = kind === "v" && items.every((e) => e.r.status === "scheduled") ? " scheduled" : "";
        const initial = state.data.children.length > 1 ? esc(c.name.slice(0, 1)) : "";
        const style = kind === "m" ? `style="background:${esc(childColor(c))}"` : "";
        marks.push(`<span class="mark ${kind}${sched}" ${style}>${label}${initial}${(kind === "f" || kind === "d") && items.length > 1 ? "×" + items.length : ""}</span>`);
      }
    }
    if (list.some((e) => e.kind === "x")) marks.push('<span class="mark x" title="medicine expires">💊</span>');
    if (list.some((e) => e.kind === "r")) marks.push('<span class="mark x" title="reminder">🔔</span>');
    const cls = ["cal-day", d.getMonth() !== m.getMonth() ? "other" : "", key === today ? "today" : "",
      key === state.selectedDate ? "selected" : ""].join(" ");
    cells.push(`<div class="${cls}" data-date="${key}"><span class="num">${d.getDate()}</span>
      <div class="cal-marks">${marks.join("")}</div></div>`);
  }
  view.innerHTML = `<div class="cal-layout">
    <div class="card">
      <div class="cal-head">
        <button class="btn" id="prev">‹</button><h2>${esc(monthName)}</h2>
        <button class="btn" id="today">Today</button><button class="btn" id="next">›</button>
      </div>
      <div class="cal-grid">${dows.join("")}${cells.join("")}</div>
      <div class="legend"><span>⚖ measurement</span><span>🌡 fever reading</span>
        <span>💉 vaccine (outlined = scheduled)</span><span>🩺🦷🤢🏫… event</span><span>💊 treatment dose / medicine expires</span><span>🍽 food</span><span>🔔 reminder</span></div>
    </div>
    <div class="card" id="day-panel"></div>
  </div>`;
  view.querySelector("#prev").onclick = () => { state.month = new Date(m.getFullYear(), m.getMonth() - 1, 1); render(); };
  view.querySelector("#next").onclick = () => { state.month = new Date(m.getFullYear(), m.getMonth() + 1, 1); render(); };
  view.querySelector("#today").onclick = () => { state.month = firstOfMonth(new Date()); state.selectedDate = today; render(); };
  view.querySelectorAll(".cal-day").forEach((el) => el.addEventListener("click", () => {
    state.selectedDate = el.dataset.date;
    const d = parseDate(el.dataset.date);
    if (d.getMonth() !== m.getMonth()) state.month = firstOfMonth(d);
    render();
  }));
  renderDayPanel(view.querySelector("#day-panel"), events[state.selectedDate] || []);
}

function describeEntry(e) {
  const r = e.r, c = childById(r.child_id);
  if (e.kind === "m") {
    const parts = [];
    if (r.weight_kg != null) parts.push(`${fmtNum(r.weight_kg, 2)} kg <span class="muted">${fmtPct(percentileFor(c, "weight", r.date, r.weight_kg))}</span>`);
    if (r.height_cm != null) parts.push(`${fmtNum(r.height_cm, 1)} cm <span class="muted">${fmtPct(percentileFor(c, "height", r.date, r.height_cm))}</span>`);
    if (r.head_cm != null) parts.push(`head ${fmtNum(r.head_cm, 1)} cm`);
    return parts.join("<br>");
  }
  if (e.kind === "f") {
    const t = r.temperature_c != null ? `<span class="${r.temperature_c >= 38 ? "hot" : ""}">${fmtNum(r.temperature_c, 1)} °C</span>` : "";
    const med = r.medication ? ` · ${esc(r.medication)}${r.dose ? " " + esc(r.dose) : ""}` : "";
    return `<b>${esc(r.time)}</b> ${t}${med}${r.notes ? `<br><span class="muted">${esc(r.notes)}</span>` : ""}`;
  }
  if (e.kind === "v") return `${esc(r.vaccine)}${r.dose ? " · " + esc(r.dose) : ""} <span class="badge">${esc(r.status)}</span>${clipBadge("vaccines", r.id)}`;
  if (e.kind === "d") return `💊 <b>${esc(r.time)}</b> ${esc(r.medicine)}${r.tdose ? " " + esc(r.tdose) : ""} <span class="badge">treatment dose</span>${r.note ? `<br><span class="muted">${esc(r.note)}</span>` : ""}`;
  if (e.kind === "o") return `🍽 <b>${esc(r.food)}</b>${r.reaction !== "none" ? ` <span class="badge ${r.reaction === "mild" ? "warn" : "hot"}">${esc(REACTION_LABEL[r.reaction])} reaction</span>` : ""}${r.reaction_notes ? `<br><span class="muted">${esc(r.reaction_notes)}</span>` : ""}`;
  if (e.kind === "r") return `🔔 <b>${esc(r.title)}</b> <span class="badge">${r.due_date ? "due" : "shows from"}</span>${r.text ? `<br><span class="muted">${esc(r.text)}</span>` : ""}`;
  if (e.kind === "x") return `💊 <b>${esc(r.name)}</b> expires today${r.location ? ` <span class="muted">(${esc(r.location)})</span>` : ""}`;
  const span = r.end_date && r.end_date !== r.date ? ` <span class="muted">${esc(fmtDate(r.date))} → ${esc(fmtDate(r.end_date))}</span>` : "";
  return `${EVENT_ICON[r.category] || "✎"} ${r.time ? `<b>${esc(r.time)}</b> ` : ""}<b>${esc(r.title)}</b> <span class="badge">${esc(eventLabel(r.category))}</span>${span}${clipBadge("notes", r.id)}${r.text ? `<br><span class="muted">${esc(r.text)}</span>` : ""}`;
}

function renderDayPanel(panel, list) {
  const title = parseDate(state.selectedDate).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const groups = visibleChildren().map((c) => {
    const items = list.filter((e) => e.r.child_id === c.id)
      .sort((a, b) => (a.kind + (a.r.time || "")).localeCompare(b.kind + (b.r.time || "")));
    if (!items.length) return "";
    return `<h3><span class="dot" style="background:${esc(childColor(c))}"></span> ${esc(c.name)}
      <span class="muted">· ${esc(ageLabel(c, state.selectedDate))}</span></h3>` +
      items.map((e) => `<div class="entry ${e.kind}" data-res="${e.res}" data-id="${e.r.id}">${describeEntry(e)}</div>`).join("");
  }).join("") + (list.some((e) => e.kind === "x" || e.kind === "r") ? `<h3>Family</h3>` +
      list.filter((e) => e.kind === "x" || e.kind === "r").map((e) => `<div class="entry x" data-res="${e.res}" data-id="${e.r.id}">${describeEntry(e)}</div>`).join("") : "");
  panel.innerHTML = `<h2>${esc(title)}</h2>${groups || '<p class="empty">Nothing recorded on this day.</p>'}
    <div class="add-buttons">
      <button class="btn" data-add="measurements">+ Weight / height</button>
      <button class="btn" data-add="fever_readings">+ Fever reading</button>
      <button class="btn" data-add="vaccines">+ Vaccine</button>
      <button class="btn" data-add="notes">+ Event (visit, tooth…)</button>
    </div>`;
  panel.querySelectorAll(".entry").forEach((el) => el.addEventListener("click", () => editRow(el.dataset.res, Number(el.dataset.id))));
  panel.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => openForm(b.dataset.add, { date: state.selectedDate })));
}

// ---------------------------------------------------------------------------
// Growth charts (one set per child)
// ---------------------------------------------------------------------------
function growthChart(child, measure) {
  const info = MEASURE_INFO[measure];
  const table = state.who.tables[measure][child.sex];
  const maxRef = table[table.length - 1][0];
  const points = state.data.measurements
    .filter((r) => r.child_id === child.id && r[info.field] != null)
    .map((r) => ({ age: ageYears(child, r.date), v: r[info.field], date: r.date }))
    .filter((p) => p.age >= 0);
  const nowAge = ageYears(child, isoDate(new Date()));
  const lastAge = Math.max(nowAge, ...points.map((p) => p.age), 0);
  let xMax = lastAge < 1 ? 1 : lastAge < 2 ? 2 : lastAge < 5 ? Math.ceil(lastAge + 0.5) : Math.ceil(lastAge + 1);
  xMax = Math.min(xMax, maxRef);
  const xMin = 0;
  const useMonths = xMax <= 2.01;

  // reference curves
  const curves = CURVES.map(() => []);
  for (const row of table) {
    if (row[0] > xMax + 1e-9) break;
    CURVES.forEach((c, i) => curves[i].push([row[0], valueAtZ([row[1], row[2], row[3]], c.z)]));
  }
  const allY = curves.flat().map((p) => p[1]).concat(points.map((p) => p.v));
  let yMin = Math.min(...allY), yMax = Math.max(...allY);
  const pad = (yMax - yMin) * 0.05; yMin = Math.max(0, yMin - pad); yMax += pad;

  const W = 520, H = 330, L = 44, R = 34, T = 14, B = 34;
  const sx = (a) => L + ((a - xMin) / (xMax - xMin)) * (W - L - R);
  const sy = (v) => H - B - ((v - yMin) / (yMax - yMin)) * (H - T - B);
  const path = (pts) => pts.map((p, i) => `${i ? "L" : "M"}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join("");

  const parts = [`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(info.title)}">`];
  // grid and axes
  const yStep = niceStep((yMax - yMin) / 6);
  for (let y = Math.ceil(yMin / yStep) * yStep; y <= yMax; y += yStep) {
    parts.push(`<line class="grid" x1="${L}" x2="${W - R}" y1="${sy(y)}" y2="${sy(y)}"/>`,
      `<text x="${L - 6}" y="${sy(y) + 4}" text-anchor="end">${+y.toFixed(1)}</text>`);
  }
  const xStep = useMonths ? (xMax <= 1 ? 1 / 12 : 2 / 12) : xMax <= 6 ? 0.5 : 1;
  for (let x = 0; x <= xMax + 1e-9; x += xStep) {
    const lbl = useMonths ? Math.round(x * 12) : (Number.isInteger(+x.toFixed(6)) ? x.toFixed(0) : "");
    parts.push(`<line class="grid" x1="${sx(x)}" x2="${sx(x)}" y1="${T}" y2="${H - B}"/>`);
    if (lbl !== "") parts.push(`<text x="${sx(x)}" y="${H - B + 14}" text-anchor="middle">${lbl}</text>`);
  }
  parts.push(`<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle">Age (${useMonths ? "months" : "years"})</text>`,
    `<text x="12" y="${T + 4}" transform="rotate(-90 12 ${T + 4})" text-anchor="end">${info.unit}</text>`,
    `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`,
    `<line class="axis" x1="${L}" x2="${L}" y1="${T}" y2="${H - B}"/>`);
  // band P15-P85
  const band = curves[1].concat(curves[3].slice().reverse());
  parts.push(`<path class="band" d="${path(band)}Z"/>`);
  CURVES.forEach((c, i) => {
    const cls = c.p === 50 ? "p50" : `pctl ${c.p === 3 || c.p === 97 ? "outer" : ""}`;
    parts.push(`<path class="${cls}" d="${path(curves[i])}"/>`);
    const last = curves[i][curves[i].length - 1];
    if (last) parts.push(`<text class="label" x="${sx(last[0]) + 3}" y="${sy(last[1]) + 3}">P${c.p}</text>`);
  });
  // child line
  const color = esc(childColor(child));
  const inRange = points.filter((p) => p.age <= xMax).sort((a, b) => a.age - b.age);
  if (inRange.length > 1) parts.push(`<path class="kid" stroke="${color}" d="${path(inRange.map((p) => [p.age, p.v]))}"/>`);
  for (const p of inRange) {
    const pct = fmtPct(percentileFor(child, measure, p.date, p.v));
    parts.push(`<circle cx="${sx(p.age)}" cy="${sy(p.v)}" r="4" fill="${color}" stroke="#fff" stroke-width="1.5">
      <title>${esc(fmtDate(p.date))} · ${esc(ageLabel(child, p.date))}\n${fmtNum(p.v, info.digits)} ${info.unit} · ${esc(pct)}</title></circle>`);
  }
  parts.push("</svg>");
  const outside = points.length - inRange.length;
  return `<div class="card"><h3 style="margin-top:0">${esc(info.title)}</h3>${parts.join("")}
    <p class="muted" style="font-size:12px;margin:6px 0 0">WHO ${child.sex === "male" ? "boys" : "girls"} · lines P3, P15, P50, P85, P97.
    ${outside ? `${outside} point(s) outside the WHO age range not shown.` : ""}</p></div>`;
}
function niceStep(raw) {
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / pow;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * pow;
}

function renderGrowth(view) {
  const kids = visibleChildren();
  if (!state.who) { view.innerHTML = '<p class="error">WHO reference data could not be loaded.</p>'; return; }
  view.innerHTML = kids.map((c) => {
    const hasHead = state.data.measurements.some((r) => r.child_id === c.id && r.head_cm != null);
    const showHead = hasHead && ageYears(c, isoDate(new Date())) <= 5.5;
    const rows = state.data.measurements.filter((r) => r.child_id === c.id).slice().reverse();
    return `<section>
      <div class="row"><h2 style="margin:6px 0"><span class="dot" style="background:${esc(childColor(c))}"></span>
        ${esc(c.name)} <span class="muted">· ${esc(ageLabel(c, isoDate(new Date())))}</span></h2>
        <span class="spacer"></span><button class="btn primary" data-add="${c.id}">+ Measurement</button></div>
      <div class="charts">${growthChart(c, "weight")}${growthChart(c, "height")}${showHead ? growthChart(c, "head") : ""}</div>
      <div class="card table-wrap"><table><thead><tr><th>Date</th><th>Age</th><th class="num">Weight (kg)</th><th>Weight pct.</th>
        <th class="num">Height (cm)</th><th>Height pct.</th><th class="num">Head (cm)</th><th>Notes</th></tr></thead><tbody>
        ${rows.map((r) => `<tr class="click" data-id="${r.id}"><td>${esc(fmtDate(r.date))}</td><td>${esc(ageLabel(c, r.date))}</td>
          <td class="num">${fmtNum(r.weight_kg, 2)}</td><td class="muted">${fmtPct(percentileFor(c, "weight", r.date, r.weight_kg))}</td>
          <td class="num">${fmtNum(r.height_cm, 1)}</td><td class="muted">${fmtPct(percentileFor(c, "height", r.date, r.height_cm))}</td>
          <td class="num">${fmtNum(r.head_cm, 1)}</td><td>${esc(r.notes)}</td></tr>`).join("") ||
          '<tr><td colspan="8" class="empty">No measurements yet.</td></tr>'}
      </tbody></table></div></section>`;
  }).join("");
  view.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () =>
    openForm("measurements", { child_id: Number(b.dataset.add), date: isoDate(new Date()) })));
  view.querySelectorAll("tr.click").forEach((tr) => tr.addEventListener("click", () => editRow("measurements", Number(tr.dataset.id))));
}

// ---------------------------------------------------------------------------
// Fever log: grouped by child and day, with a small temperature chart
// ---------------------------------------------------------------------------
function minutesBetween(a, b) {
  return (new Date(`${b.date}T${b.time}`) - new Date(`${a.date}T${a.time}`)) / 60000;
}
function fmtGap(min) {
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}
function dayTempChart(readings) {
  const pts = readings.filter((r) => r.temperature_c != null);
  if (pts.length < 2) return "";
  const W = 320, H = 110, L = 30, R = 14, T = 8, B = 20;
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const x0 = 0, x1 = 1440;
  const yMin = Math.min(36, ...pts.map((p) => p.temperature_c)) - 0.2;
  const yMax = Math.max(39, ...pts.map((p) => p.temperature_c)) + 0.2;
  const sx = (m) => L + ((m - x0) / (x1 - x0)) * (W - L - R);
  const sy = (v) => H - B - ((v - yMin) / (yMax - yMin)) * (H - T - B);
  const out = [`<svg class="chart" viewBox="0 0 ${W} ${H}" style="max-width:420px">`];
  for (const h of [0, 6, 12, 18, 24]) out.push(`<line class="grid" x1="${sx(h * 60)}" x2="${sx(h * 60)}" y1="${T}" y2="${H - B}"/><text x="${sx(h * 60)}" y="${H - 6}" text-anchor="middle">${h}h</text>`);
  for (const v of [37, 38, 39, 40]) if (v > yMin && v < yMax) out.push(`<line class="grid" x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}"/><text x="${L - 4}" y="${sy(v) + 4}" text-anchor="end">${v}</text>`);
  out.push(`<line x1="${L}" x2="${W - R}" y1="${sy(38)}" y2="${sy(38)}" stroke="#f0b9a5" stroke-dasharray="3 3"/>`);
  out.push(`<path fill="none" stroke="#d0582c" stroke-width="2" d="${pts.map((p, i) => `${i ? "L" : "M"}${sx(toMin(p.time)).toFixed(1)},${sy(p.temperature_c).toFixed(1)}`).join("")}"/>`);
  for (const p of readings) {
    if (p.temperature_c != null) out.push(`<circle cx="${sx(toMin(p.time))}" cy="${sy(p.temperature_c)}" r="3" fill="#d0582c"/>`);
    if (p.medication) out.push(`<text x="${sx(toMin(p.time))}" y="${T + 8}" text-anchor="middle" style="fill:#3a64b0">💊</text>`);
  }
  out.push("</svg>");
  return out.join("");
}

function renderFever(view) {
  const readings = forVisible(state.data.fever_readings);
  // time since previous dose of the same medication (same child, across days)
  const lastDose = {}, gaps = {};
  for (const r of readings) {
    if (!r.medication) continue;
    const key = `${r.child_id}|${r.medication.trim().toLowerCase()}`;
    if (lastDose[key]) gaps[r.id] = minutesBetween(lastDose[key], r);
    lastDose[key] = r;
  }
  const groups = {};
  readings.forEach((r) => { const k = `${r.date}|${r.child_id}`; (groups[k] = groups[k] || []).push(r); });
  const keys = Object.keys(groups).sort().reverse();
  view.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 style="margin:0">Fever log</h2><span class="spacer"></span>
      <button class="btn primary" id="add-fever">+ Reading now</button></div>` +
    (keys.map((k) => {
      const list = groups[k], c = childById(list[0].child_id);
      const temps = list.filter((r) => r.temperature_c != null).map((r) => r.temperature_c);
      const max = temps.length ? Math.max(...temps) : null;
      return `<div class="card">
        <div class="row"><h3 style="margin:0"><span class="dot" style="background:${esc(childColor(c))}"></span> ${esc(c.name)} · ${esc(fmtDate(list[0].date))}</h3>
          ${max != null ? `<span class="badge ${max >= 38 ? "hot" : ""}">max ${fmtNum(max, 1)} °C</span>` : ""}
          <span class="spacer"></span><button class="btn" data-add="${esc(k)}">+ Reading</button></div>
        ${dayTempChart(list)}
        <div class="table-wrap"><table><thead><tr><th>Time</th><th class="num">Temp (°C)</th><th>Medication</th><th>Dose</th>
          <th>Since previous dose</th><th>Notes</th></tr></thead><tbody>
          ${list.map((r) => `<tr class="click" data-id="${r.id}"><td>${esc(r.time)}</td>
            <td class="num ${r.temperature_c >= 38 ? "hot" : ""}">${fmtNum(r.temperature_c, 1)}</td>
            <td>${esc(r.medication)}</td><td>${esc(r.dose)}</td>
            <td class="muted">${gaps[r.id] != null ? fmtGap(gaps[r.id]) : ""}</td><td>${esc(r.notes)}</td></tr>`).join("")}
        </tbody></table></div></div>`;
    }).join("") || '<p class="empty">No fever readings yet.</p>');
  view.querySelector("#add-fever").onclick = () => openForm("fever_readings", { date: isoDate(new Date()), time: nowTime() });
  view.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => {
    const [d, cid] = b.dataset.add.split("|");
    openForm("fever_readings", { date: d, child_id: Number(cid), time: d === isoDate(new Date()) ? nowTime() : "" });
  }));
  view.querySelectorAll("tr.click").forEach((tr) => tr.addEventListener("click", () => editRow("fever_readings", Number(tr.dataset.id))));
}

// ---------------------------------------------------------------------------
// Vaccines and notes
// ---------------------------------------------------------------------------
function simpleTable(view, resource, title, columns, rowFn) {
  const kids = visibleChildren();
  view.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 style="margin:0">${esc(title)}</h2><span class="spacer"></span>
    <button class="btn primary" id="add-row">+ Add</button></div>` +
    kids.map((c) => {
      const rows = state.data[resource].filter((r) => r.child_id === c.id).slice().reverse();
      return `<div class="card table-wrap"><h3 style="margin-top:0"><span class="dot" style="background:${esc(childColor(c))}"></span> ${esc(c.name)}</h3>
        <table><thead><tr>${columns.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>
        ${rows.map((r) => `<tr class="click" data-id="${r.id}">${rowFn(r, c)}</tr>`).join("") ||
          `<tr><td colspan="${columns.length}" class="empty">Nothing recorded yet.</td></tr>`}
        </tbody></table></div>`;
    }).join("");
  view.querySelector("#add-row").onclick = () => openForm(resource, { date: isoDate(new Date()) });
  view.querySelectorAll("tr.click").forEach((tr) => tr.addEventListener("click", () => editRow(resource, Number(tr.dataset.id))));
}
function renderVaccines(view) {
  simpleTable(view, "vaccines", "Vaccines", ["Date", "Age", "Vaccine", "Dose", "Status", "Lot", "Place", "Notes"], (r, c) =>
    `<td>${esc(fmtDate(r.date))}</td><td>${esc(ageLabel(c, r.date))}</td><td>${esc(r.vaccine)}${clipBadge("vaccines", r.id)}</td><td>${esc(r.dose)}</td>
     <td><span class="badge">${esc(r.status)}</span></td><td>${esc(r.lot)}</td><td>${esc(r.place)}</td><td>${esc(r.notes)}</td>`);
}

// ---------------------------------------------------------------------------
// Children and backup
// ---------------------------------------------------------------------------
function renderSettings(view) {
  view.innerHTML = `<div class="card"><div class="row"><h2 style="margin:0">Children</h2><span class="spacer"></span>
      <button class="btn primary" id="add-child">+ Add child</button></div>
      <div class="table-wrap"><table><thead><tr><th></th><th>Name</th><th>Sex</th><th>Birth date</th><th>Age</th><th>Blood type</th><th>Allergies</th><th>Health card</th><th>Paediatrician</th><th>Health centre</th></tr></thead><tbody>
      ${state.data.children.map((c) => `<tr class="click" data-id="${c.id}"><td><span class="dot" style="background:${esc(childColor(c))}"></span></td>
        <td>${esc(c.name)}</td><td>${esc(c.sex)}</td><td>${esc(fmtDate(c.birth_date))}</td><td>${esc(ageLabel(c, isoDate(new Date())))}</td>
        <td>${esc(c.blood_type)}</td><td>${esc(c.allergies)}</td><td>${esc(c.health_card)}</td><td>${esc(c.paediatrician)}</td><td>${esc(c.health_centre)}</td></tr>`).join("") || '<tr><td colspan="10" class="empty">No children yet.</td></tr>'}
      </tbody></table></div></div>
    <div class="card"><h2>Configuration</h2>
      <p class="muted">Phone numbers, vaccination centres, calendars, travel data, home kit and alert settings are in the <code>config/</code> folder next to <code>data/</code>. Edit a file with any text editor, save, and reload this page. Delete a file and restart the app to get the original back. See README, section Configuration.</p>
      <table><tbody>${(state.configFiles || []).map((f) => { const errs = (state.configErrors || []).filter((e) => e.file === f);
        return `<tr><td><code>config/${esc(f)}</code></td><td>${errs.length ? `<span class="badge hot">${esc(errs.map((e) => e.error).join("; "))}</span>` : '<span class="badge ok">ok</span>'}</td></tr>`; }).join("")}</tbody></table></div>
    <div class="card"><h2>Useful numbers</h2><table><tbody>
      ${(state.ref ? state.ref.useful_numbers.items : []).map((n) => `<tr><td><b>${esc(n.name)}</b><br><span class="muted" style="font-size:12px">${esc(n.note)}</span></td>
        <td style="white-space:nowrap"><a href="tel:${esc(n.phone.replace(/[^0-9]/g, ""))}">${esc(n.phone)}</a></td></tr>`).join("")}
      ${state.data.children.filter((c) => c.paediatrician || c.health_centre).map((c) => `<tr><td><b>${esc(c.name)}</b>: paediatrician / health centre</td><td>${esc([c.paediatrician, c.health_centre].filter(Boolean).join(" · "))}</td></tr>`).join("")}
      </tbody></table>
      ${state.ref ? `<p class="muted" style="font-size:12px">Sources: ${state.ref.useful_numbers.sources.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a>`).join(" · ")}</p>` : ""}</div>
    <div class="card"><h2>Backup</h2>
      <p class="muted">Data is stored in the <code>data/</code> folder on the host (database and photos). Download a JSON backup regularly and keep a copy elsewhere.</p>
      <div class="row">
        <a class="btn" href="/api/export">Download backup (JSON)</a>
        <label class="btn">Restore from backup…<input type="file" id="import-file" accept="application/json" hidden></label>
      </div>
      <h3>CSV export</h3>
      <div class="row">${RESOURCES.map((r) => `<a class="btn" href="/api/export.csv?table=${r}">${esc(r)}.csv</a>`).join("")}</div>
      <p id="import-msg" class="muted"></p>
    </div>
    <div class="card muted" style="font-size:13px">Growth references: ${esc(state.who ? state.who.source : "not loaded")}.
      From 0 to 2 years the WHO curve is recumbent length; from 2 years it is standing height (about 0.7 cm lower).
      Percentiles are a reference to discuss with your paediatrician, not a diagnosis.</div>`;
  view.querySelector("#add-child").onclick = () => openForm("children");
  view.querySelectorAll("tr.click").forEach((tr) => tr.addEventListener("click", () => editRow("children", Number(tr.dataset.id))));
  view.querySelector("#import-file").addEventListener("change", async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    if (!confirm("Restoring replaces ALL current data with the backup. Continue?")) { ev.target.value = ""; return; }
    const msg = view.querySelector("#import-msg");
    try {
      const data = JSON.parse(await file.text());
      const res = await api("POST", "/api/import", data);
      await loadAll();
      render();
      document.getElementById("import-msg").textContent = "Restored: " + Object.entries(res.imported).map(([k, v]) => `${v} ${k}`).join(", ");
    } catch (err) {
      msg.textContent = "Restore failed: " + err.message;
    }
  });
}

// ---------------------------------------------------------------------------
// Compare: all children on the same charts
// ---------------------------------------------------------------------------
function lineChart({ series, xMax, yMin, yMax, unit, hlines = [], title }) {
  const W = 560, H = 330, L = 44, R = 40, T = 14, B = 34;
  const useMonths = xMax <= 2.01;
  const sx = (a) => L + (a / xMax) * (W - L - R);
  const sy = (v) => H - B - ((v - yMin) / (yMax - yMin)) * (H - T - B);
  const path = (pts) => pts.map((p, i) => `${i ? "L" : "M"}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join("");
  const out = [`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">`];
  const yStep = niceStep((yMax - yMin) / 6);
  for (let y = Math.ceil(yMin / yStep) * yStep; y <= yMax + 1e-9; y += yStep) {
    out.push(`<line class="grid" x1="${L}" x2="${W - R}" y1="${sy(y)}" y2="${sy(y)}"/>`,
      `<text x="${L - 6}" y="${sy(y) + 4}" text-anchor="end">${+y.toFixed(1)}</text>`);
  }
  const xStep = useMonths ? (xMax <= 1 ? 1 / 12 : 2 / 12) : xMax <= 6 ? 0.5 : 1;
  for (let x = 0; x <= xMax + 1e-9; x += xStep) {
    const lbl = useMonths ? Math.round(x * 12) : (Number.isInteger(+x.toFixed(6)) ? x.toFixed(0) : "");
    out.push(`<line class="grid" x1="${sx(x)}" x2="${sx(x)}" y1="${T}" y2="${H - B}"/>`);
    if (lbl !== "") out.push(`<text x="${sx(x)}" y="${H - B + 14}" text-anchor="middle">${lbl}</text>`);
  }
  out.push(`<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle">Age (${useMonths ? "months" : "years"})</text>`,
    `<text x="12" y="${T + 4}" transform="rotate(-90 12 ${T + 4})" text-anchor="end">${esc(unit)}</text>`,
    `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`,
    `<line class="axis" x1="${L}" x2="${L}" y1="${T}" y2="${H - B}"/>`);
  for (const h of hlines) {
    if (h.y < yMin || h.y > yMax) continue;
    out.push(`<line x1="${L}" x2="${W - R}" y1="${sy(h.y)}" y2="${sy(h.y)}" class="${h.y === 0 ? "p50" : "pctl"}"/>`,
      `<text class="label" x="${W - R + 3}" y="${sy(h.y) + 3}">${esc(h.label)}</text>`);
  }
  for (const s of series) {
    if (!s.points.length) continue;
    if (s.points.length > 1) {
      out.push(`<path fill="none" stroke="${esc(s.color)}" stroke-width="${s.dashed ? 1.3 : 2}" ${s.dashed ? 'stroke-dasharray="5 4" opacity="0.6"' : ""} d="${path(s.points)}"/>`);
    }
    if (s.dots) {
      for (const p of s.points) {
        out.push(`<circle cx="${sx(p[0])}" cy="${sy(p[1])}" r="3.5" fill="${esc(s.color)}" stroke="#fff" stroke-width="1.2"><title>${esc(p[2] || "")}</title></circle>`);
      }
    }
  }
  out.push("</svg>");
  return out.join("");
}

function renderCompare(view) {
  const kids = state.data.children;
  if (!state.who) { view.innerHTML = '<p class="error">WHO reference data could not be loaded.</p>'; return; }
  const today = isoDate(new Date());
  const maxAge = Math.max(...kids.map((c) => ageYears(c, today)), 0.5);
  const legend = kids.map((c) => `<span class="chip"><span class="dot" style="background:${esc(childColor(c))}"></span>${esc(c.name)}
    <span class="muted">(${c.sex === "male" ? "boy" : "girl"})</span></span>`).join(" ");
  const cards = [];
  for (const measure of ["weight", "height"]) {
    const info = MEASURE_INFO[measure];
    const table0 = state.who.tables[measure].male;
    const xMax = Math.min(maxAge < 1 ? 1 : maxAge < 2 ? 2 : maxAge < 5 ? Math.ceil(maxAge + 0.5) : Math.ceil(maxAge + 1),
      table0[table0.length - 1][0]);
    const valueSeries = [], zSeries = [];
    const values = [], zs = [];
    for (const c of kids) {
      const pts = state.data.measurements
        .filter((r) => r.child_id === c.id && r[info.field] != null)
        .map((r) => ({ age: ageYears(c, r.date), v: r[info.field], date: r.date }))
        .filter((p) => p.age >= 0 && p.age <= xMax)
        .sort((a, b) => a.age - b.age);
      const color = childColor(c);
      const median = state.who.tables[measure][c.sex].filter((row) => row[0] <= xMax).map((row) => [row[0], row[2]]);
      valueSeries.push({ color, dashed: true, points: median });
      valueSeries.push({ color, dots: true, points: pts.map((p) => [p.age, p.v, `${c.name} · ${fmtDate(p.date)} · ${fmtNum(p.v, info.digits)} ${info.unit}`]) });
      values.push(...pts.map((p) => p.v), ...median.map((m) => m[1]));
      const zp = pts.map((p) => {
        const r = percentileFor(c, measure, p.date, p.v);
        return r ? [p.age, r.z, `${c.name} · ${fmtDate(p.date)} · ${fmtPct(r)}`] : null;
      }).filter(Boolean);
      zSeries.push({ color, dots: true, points: zp });
      zs.push(...zp.map((p) => p[1]));
    }
    const vMin = Math.max(0, Math.min(...values) * 0.95), vMax = Math.max(...values) * 1.05;
    const zMin = Math.min(-2.5, ...zs) - 0.2, zMax = Math.max(2.5, ...zs) + 0.2;
    cards.push(`<div class="card"><h3 style="margin-top:0">${esc(info.title)}</h3>
      ${lineChart({ series: valueSeries, xMax, yMin: vMin, yMax: vMax, unit: info.unit, title: info.title })}
      <p class="muted" style="font-size:12px;margin:6px 0 0">Dashed line: WHO median (P50) for each child's sex.</p></div>`);
    cards.push(`<div class="card"><h3 style="margin-top:0">${esc(info.title)} - percentile position</h3>
      ${lineChart({ series: zSeries, xMax, yMin: zMin, yMax: zMax, unit: "z-score", title: info.title + " z",
        hlines: CURVES.map((c) => ({ y: c.z, label: "P" + c.p })) })}
      <p class="muted" style="font-size:12px;margin:6px 0 0">z-score against each child's own WHO curve (boys or girls), so children of different sex can be compared. A line that stays at the same height means the child keeps the same percentile.</p></div>`);
  }
  view.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 style="margin:0">Compare children</h2>
    <span class="spacer"></span>${legend}</div><div class="charts">${cards.join("")}</div>`;
}

// ---------------------------------------------------------------------------
// Vaccines: Spanish calendar (view "guide") and travel by region, China, CVI directory (view "travel")
// ---------------------------------------------------------------------------
function addMonths(dateStr, months) {
  const d = parseDate(dateStr);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return isoDate(d);
}
function fmtAgeMonths(m) {
  if (m === 0) return "birth";
  if (m < 24) return `${m} mo`;
  return m % 12 === 0 ? `${m / 12} y` : `${Math.floor(m / 12)} y ${m % 12} mo`;
}
function scheduleFor(child) {
  const today = isoDate(new Date());
  const rows = [];
  for (const item of state.ref.spain_schedule.items) {
    item.ages_months.forEach((m, i) => {
      const dose = `${i + 1} of ${item.ages_months.length}`;
      const due = addMonths(child.birth_date, m);
      const match = state.data.vaccines.find((v) => v.child_id === child.id &&
        v.vaccine.trim().toLowerCase() === item.vaccine.toLowerCase() && (v.dose || "").trim() === dose);
      let status;
      if (match) status = match.status;
      else status = due <= today ? "not recorded" : "upcoming";
      rows.push({ vaccine: item.vaccine, dose, months: m, due, status, match });
    });
  }
  return rows.sort((a, b) => a.due.localeCompare(b.due) || a.vaccine.localeCompare(b.vaccine));
}
function renderGuide(view) {
  const ref = state.ref;
  if (!ref) { view.innerHTML = '<p class="error">Reference data could not be loaded.</p>'; return; }
  const sp = ref.spain_schedule, cn = ref.china_travel, cvi = ref.cvi;
  const srcList = (list) => `<p class="muted" style="font-size:12px">Sources: ${list.map((s) =>
    `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>`).join(" · ")} (retrieved ${esc(setting("reference_data_retrieved", ""))})</p>`;

  const perChild = visibleChildren().map((c) => {
    const rows = scheduleFor(c);
    const upcoming = rows.filter((r) => r.status === "upcoming").length;
    return `<details class="card table-wrap" ${state.childId != null ? "open" : ""}><summary class="row" style="cursor:pointer"><h3 style="margin:0;display:inline"><span class="dot" style="background:${esc(childColor(c))}"></span>
        ${esc(c.name)} <span class="muted">· born ${esc(fmtDate(c.birth_date))}</span></h3><span class="spacer"></span>
        <span class="badge">${rows.filter((r) => r.status === "given").length} given · ${rows.filter((r) => r.status === "scheduled").length} scheduled · ${rows.filter((r) => r.status === "not recorded").length} not recorded · ${upcoming} upcoming</span>
        <button class="btn" data-bulk="${c.id}" ${upcoming ? "" : "disabled"}>Add ${upcoming} upcoming as scheduled</button></summary>
      <table><thead><tr><th>Due</th><th>Age</th><th>Vaccine</th><th>Dose</th><th>Status</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${esc(fmtDate(r.due))}</td><td>${esc(fmtAgeMonths(r.months))}</td><td>${esc(r.vaccine)}</td>
        <td>${esc(r.dose)}</td><td><span class="badge ${r.status === "not recorded" ? "hot" : ""}">${esc(r.status)}</span></td>
        <td>${r.match ? `<button class="btn" data-edit="${r.match.id}">Open</button>` :
          `<button class="btn" data-rec='${esc(JSON.stringify({ child_id: c.id, vaccine: r.vaccine, dose: r.dose, date: r.due, status: r.status === "upcoming" ? "scheduled" : "given" }))}'>Record</button>`}</td></tr>`).join("")}
      </tbody></table>
      <p class="muted" style="font-size:12px">A dose counts as recorded when a vaccine entry has exactly this name and dose. "Not recorded" means the due date has passed and there is no entry here; it does not mean it was not given. Use the date in the health book when you record it.</p></details>`;
  }).join("");

  const communities = [...new Set(cvi.centres.map((r) => r[0]))].sort();
  const today = isoDate(new Date());
  const ma = ref.min_ages;
  const kidsNow = visibleChildren();
  const eligibility = (c, months, maxMonths) => {
    const from = addMonths(c.birth_date, months);
    if (maxMonths != null && addMonths(c.birth_date, maxMonths + 1) <= today) return '<span class="badge muted">past this age</span>';
    return from <= today ? '<span class="badge ok">✓ now</span>' : `<span class="badge">from ${esc(fmtDate(from))}</span>`;
  };
  const minAgesHtml = `<div class="card"><h2>${esc(ma.title)}</h2>
      <p class="muted">${esc(ma.note)}</p>
      <div class="table-wrap"><table><thead><tr><th>Vaccine</th><th>Minimum age</th><th>Schedule</th>
        ${kidsNow.map((c) => `<th><span class="dot" style="background:${esc(childColor(c))}"></span> ${esc(c.name)}</th>`).join("")}</tr></thead><tbody>
      ${ma.items.map((i) => `<tr><td><b>${esc(i.vaccine)}</b></td><td>${i.min_months ? esc(fmtAgeMonths(i.min_months)) : "any age"}${i.max_months != null ? ` to ${esc(fmtAgeMonths(i.max_months))}` : ""}</td>
        <td>${esc(i.schedule)}</td>${kidsNow.map((c) => `<td>${eligibility(c, i.min_months, i.max_months)}</td>`).join("")}</tr>`).join("")}
      </tbody></table></div>
      <p class="muted" style="font-size:12px">Source: <a href="${esc(ma.source.url)}" target="_blank" rel="noopener noreferrer">${esc(ma.source.title)}</a>. Whether each one is advisable depends on the destination: see the regions above.</p></div>`;
  const travelMode = state.view === "travel";
  const tv = ref.travel;
  const regionKey = state.travelRegion || setting("travel_default_region", "east_asia");
  const region = tv.regions.find((r) => r.key === regionKey) || tv.regions[0];
  const MIN_AGE_NAME = { hepA: "Hepatitis A", typhoid: "Typhoid, injectable (Vi)", yf: "Yellow fever", je: "Japanese encephalitis (Ixiaro)",
    rabies: "Rabies (pre-exposure)", men: "Meningococcal ACWY (travel)", tbe: "Tick-borne encephalitis", cholera: "Cholera (oral)" };
  const regionHtml = `<div class="card"><h2>${esc(tv.title)}</h2><p class="muted">${esc(tv.note)}</p>
      <div class="row" style="margin-bottom:10px"><input id="country-search" list="country-list" placeholder="Type a country (in English), e.g. Thailand"
        style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;min-width:280px" value="${esc(state.travelCountry || "")}">
        <datalist id="country-list">${Object.values(tv.countries).flat().sort().map((c) => `<option value="${esc(c)}">`).join("")}</datalist></div>
      <div id="country-result"></div>
      <div class="chips" style="margin:10px 0">${tv.regions.map((r) => `<button class="chip ${r.key === region.key ? "active" : ""}" data-region="${r.key}">${esc(r.name)}</button>`).join("")}</div>
      <h3>${esc(region.name)}</h3><p>${esc(region.notes)}</p>
      <div class="table-wrap"><table><thead><tr><th>To consider</th><th>Where and for whom</th>
        ${kidsNow.map((c) => `<th><span class="dot" style="background:${esc(childColor(c))}"></span> ${esc(c.name)}</th>`).join("")}<th></th></tr></thead><tbody>
      ${region.consider.map((k) => { const v = tv.vaccines[k]; const mi = ma.items.find((i) => i.vaccine === MIN_AGE_NAME[k]);
        return `<tr><td><b>${esc(v.name)}</b></td><td>${esc(v.who)}</td>${kidsNow.map((c) => `<td>${mi ? eligibility(c, mi.min_months, mi.max_months) : ""}</td>`).join("")}
        <td><a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">source</a></td></tr>`; }).join("")}
      </tbody></table></div>
      <p class="muted" style="font-size:12px">Child columns: whether the child is old enough for that vaccine (minimum ages table above). Official Spanish information: ${tv.official.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a>`).join(" · ")}. CDC Yellow Book 2026, retrieved ${esc(setting("reference_data_retrieved", ""))}.</p></div>`;
  const prio = cvi.priority_province;
  const prioRows = cvi.centres.filter((r) => r[1] === prio);
  const cviRow = (r) => `<tr><td>${esc(r[2])}</td><td>${esc(r[3])}</td>
      <td style="white-space:nowrap"><a href="tel:${esc(r[4].split(/[/(]/)[0].replace(/[^0-9]/g, ""))}">${esc(r[4])}</a></td>
      <td>${r[5] ? `<a href="mailto:${esc(r[5])}">${esc(r[5])}</a>` : ""}</td></tr>`;
  const spainHtml = `
    <div class="card"><h2>${esc(sp.title)}</h2>
      <p>${esc(sp.approved)} ${esc(sp.funding)}</p>
      <p class="muted">${esc(sp.age_note)}</p>
      <div class="table-wrap"><table><thead><tr><th>Vaccine</th><th>Ages</th><th>Notes</th></tr></thead><tbody>
      ${sp.items.map((i) => `<tr><td>${esc(i.vaccine)}</td><td>${esc(i.ages_months.map(fmtAgeMonths).join(", "))}</td><td>${esc(i.note)}</td></tr>`).join("")}
      </tbody></table></div>
      <h3>Seasonal</h3><ul>${sp.seasonal.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
      <h3>Not in the common calendar</h3><ul>${sp.not_in_common_calendar.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
      ${srcList(sp.sources)}</div>
    <h2>Calendar status per child <span class="muted" style="font-size:13px;font-weight:400">(click a child to expand)</span></h2>${perChild}`;
  const travelHtml = `
    <div class="card"><h2>${esc(cn.title)}</h2>
      <p><b>When:</b> ${esc(cn.timing)}</p><p><b>Cost:</b> ${esc(cn.costs)}</p><p class="muted">${esc(cn.vfr_note)}</p>
      <div class="table-wrap"><table><thead><tr><th>Vaccine</th><th>Who</th><th>When</th><th>Cost in Spain</th><th>Source</th></tr></thead><tbody>
      ${cn.items.map((i) => `<tr><td><b>${esc(i.vaccine)}</b></td><td>${esc(i.who)}</td><td>${esc(i.when)}</td><td>${esc(i.cost)}</td><td class="muted">${esc(i.source)}</td></tr>`).join("")}
      </tbody></table></div>
      <h3>Other health points</h3><ul>${cn.other.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
      ${srcList(cn.sources)}</div>
    <div class="card"><h2>International Vaccination Centres - ${esc(prio)} province</h2>
      <p class="muted">${esc(cvi.valencia_note)}</p>
      <div class="table-wrap"><table><thead><tr><th>City</th><th>Centre</th><th>Phone</th><th>Email</th></tr></thead>
      <tbody>${prioRows.map(cviRow).join("")}</tbody></table></div>
      <p class="muted" style="font-size:12px">${esc(cvi.note)} Sources: ${cvi.sources.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a>`).join(" · ")}</p></div>
    <div class="card"><h2>Other provinces</h2>
      <div class="row" style="margin-bottom:8px">
        <select id="cvi-community"><option value="">All communities</option>${communities.map((c) => `<option>${esc(c)}</option>`).join("")}</select>
        <input id="cvi-search" placeholder="Search province or city" style="padding:6px 9px;border:1px solid var(--line);border-radius:8px">
      </div>
      <div class="table-wrap"><table><thead><tr><th>Community</th><th>Province</th><th>City</th><th>Centre</th><th>Phone</th><th>Email</th></tr></thead>
      <tbody id="cvi-body"></tbody></table></div></div>`;
  view.innerHTML = travelMode ? regionHtml + minAgesHtml + travelHtml : spainHtml;

  if (travelMode) {
    const lists = tv.lists;
    const showCountry = () => {
      const q = view.querySelector("#country-search").value.trim().toLowerCase();
      state.travelCountry = view.querySelector("#country-search").value;
      const box = view.querySelector("#country-result");
      const name = Object.values(tv.countries).flat().find((c) => c.toLowerCase() === q);
      if (!name) { box.innerHTML = q ? '<p class="muted">Not in the list: choose the region below.</p>' : ""; return; }
      const rkey = Object.keys(tv.countries).find((k) => tv.countries[k].includes(name));
      const flags = [
        [lists.yf.includes(name), "hot", "Yellow fever risk (all or part of the country): check entry certificate rules"],
        [lists.men_belt.includes(name), "hot", "Meningitis belt (December to June)"],
        [lists.men_near.includes(name), "warn", "Next to the meningitis belt (potential risk)"],
        [lists.polio_wild.includes(name), "hot", "Wild polio endemic: polio booster, proof may be required"],
        [lists.tbe.includes(name), "warn", "Tick-borne encephalitis risk areas"],
        [lists.je_examples.includes(name), "warn", "Japanese encephalitis risk areas"],
      ].filter((f) => f[0]);
      box.innerHTML = `<div class="card" style="background:#fafaf7"><b>${esc(name)}</b> → region: ${esc(tv.regions.find((r) => r.key === rkey).name)}
        <div class="row" style="margin-top:6px">${flags.map((f) => `<span class="badge ${f[1]}">${esc(f[2])}</span>`).join("") || '<span class="muted">No country-specific flag in the lists used here; see the region.</span>'}</div></div>`;
      if (rkey !== region.key) { state.travelRegion = rkey; render(); const el = document.getElementById("country-search"); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    };
    view.querySelector("#country-search").addEventListener("input", showCountry);
    if (state.travelCountry) showCountry();
    view.querySelectorAll("[data-region]").forEach((b) => b.onclick = () => { state.travelRegion = b.dataset.region; state.travelCountry = ""; render(); });
  }
  const drawCvi = () => {
    const com = view.querySelector("#cvi-community").value;
    const q = view.querySelector("#cvi-search").value.trim().toLowerCase();
    if (!com && !q) {
      view.querySelector("#cvi-body").innerHTML = `<tr><td colspan="6" class="empty">Choose a community or type a province or city (${cvi.centres.length} centres).</td></tr>`;
      return;
    }
    const rows = cvi.centres.filter((r) => (!com || r[0] === com) && (!q || (r[1] + " " + r[2] + " " + r[3]).toLowerCase().includes(q)));
    view.querySelector("#cvi-body").innerHTML = rows.map((r) => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${esc(r[3])}</td>
      <td style="white-space:nowrap">${esc(r[4])}</td><td>${r[5] ? `<a href="mailto:${esc(r[5])}">${esc(r[5])}</a>` : ""}</td></tr>`).join("") ||
      '<tr><td colspan="6" class="empty">No centres match.</td></tr>';
  };
  if (travelMode) {
    view.querySelector("#cvi-community").addEventListener("change", drawCvi);
    view.querySelector("#cvi-search").addEventListener("input", drawCvi);
    drawCvi();
  }

  view.querySelectorAll("[data-rec]").forEach((b) => b.addEventListener("click", () => openForm("vaccines", JSON.parse(b.dataset.rec))));
  view.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => editRow("vaccines", Number(b.dataset.edit))));
  view.querySelectorAll("[data-bulk]").forEach((b) => b.addEventListener("click", async () => {
    const child = childById(Number(b.dataset.bulk));
    const rows = scheduleFor(child).filter((r) => r.status === "upcoming");
    if (!confirm(`Add ${rows.length} scheduled vaccines for ${child.name} to the calendar?`)) return;
    b.disabled = true;
    try {
      for (const r of rows) {
        await api("POST", "/api/vaccines", { child_id: child.id, date: r.due, vaccine: r.vaccine, dose: r.dose,
          status: "scheduled", notes: "From Spain 2026 calendar; confirm date with your health centre" });
      }
    } catch (err) {
      alert("Could not add all entries: " + err.message);
    }
    await loadAll();
    render();
  }));
}

// ---------------------------------------------------------------------------
// Events (stored in the "notes" table)
// ---------------------------------------------------------------------------
const EVENT_ICON = {
  doctor_visit: "🩺", checkup: "📋", emergency: "🚑", illness: "🤒", fever: "🌡", stomach: "🤢",
  respiratory: "😷", rash: "🔴", injury: "🩹", tooth: "🦷", dental: "🪥", vision: "👁", hearing: "👂", absence: "🏫",
  allergy: "⚠", milestone: "⭐", medication: "💊", other: "✎",
};
const ILLNESS_CATEGORIES = new Set(["illness", "fever", "stomach", "respiratory", "rash"]);
function eventLabel(cat) { return (EVENT_CATEGORIES.find((c) => c[0] === cat) || [cat, cat])[1]; }
function daysBetween(a, b) { return Math.round((parseDate(b) - parseDate(a)) / 86400000); }
function addDays(dateStr, n) { const d = parseDate(dateStr); d.setDate(d.getDate() + n); return isoDate(d); }

function renderEvents(view) {
  const cat = state.eventFilter || "";
  const chips = [["", "All"], ...EVENT_CATEGORIES].map(([k, l]) =>
    `<button class="chip ${cat === k ? "active" : ""}" data-cat="${k}">${k ? EVENT_ICON[k] + " " : ""}${esc(l)}</button>`).join("");
  const kids = visibleChildren();
  view.innerHTML = `<div class="row" style="margin-bottom:10px"><h2 style="margin:0">Events</h2><span class="spacer"></span>
      <button class="btn primary" id="add-event">+ Event</button></div>
    <div class="chips" style="margin-bottom:12px">${chips}</div>` +
    kids.map((c) => {
      const rows = state.data.notes.filter((r) => r.child_id === c.id && (!cat || r.category === cat)).slice().reverse();
      return `<div class="card table-wrap"><h3 style="margin-top:0"><span class="dot" style="background:${esc(childColor(c))}"></span> ${esc(c.name)}</h3>
        <table><thead><tr><th>Date</th><th>Time</th><th>Days</th><th>Age</th><th>Type</th><th>Title</th><th>Details</th></tr></thead><tbody>
        ${rows.map((r) => `<tr class="click" data-id="${r.id}"><td>${esc(fmtDate(r.date))}${r.end_date && r.end_date !== r.date ? ` → ${esc(fmtDate(r.end_date))}` : ""}</td>
          <td>${esc(r.time || "")}</td><td class="num">${r.end_date ? daysBetween(r.date, r.end_date) + 1 : 1}</td>
          <td>${esc(ageLabel(c, r.date))}</td><td>${EVENT_ICON[r.category] || ""} ${esc(eventLabel(r.category))}</td>
          <td>${esc(r.title)}${clipBadge("notes", r.id)}</td><td style="white-space:pre-wrap">${esc(r.text)}</td></tr>`).join("") ||
          '<tr><td colspan="7" class="empty">Nothing recorded yet.</td></tr>'}
        </tbody></table></div>`;
    }).join("");
  view.querySelectorAll("[data-cat]").forEach((b) => b.addEventListener("click", () => { state.eventFilter = b.dataset.cat; render(); }));
  view.querySelector("#add-event").onclick = () => openForm("notes", { date: isoDate(new Date()), category: cat || undefined });
  view.querySelectorAll("tr.click").forEach((tr) => tr.addEventListener("click", () => editRow("notes", Number(tr.dataset.id))));
}

// ---------------------------------------------------------------------------
// Medicines at home + recommended kit
// ---------------------------------------------------------------------------
function medicineStatus(m) {
  const today = isoDate(new Date());
  const discard = m.opened_date && m.use_within_days != null ? addDays(m.opened_date, m.use_within_days) : null;
  if (m.expiry_date && m.expiry_date < today) return { level: 2, text: "expired", discard };
  if (discard && discard < today) return { level: 2, text: `opened > ${m.use_within_days} d`, discard };
  const soonest = [m.expiry_date, discard].filter(Boolean).sort()[0];
  if (soonest && daysBetween(today, soonest) <= setting("alerts.medicine_expiry_warning_days", 60)) return { level: 1, text: `ends in ${daysBetween(today, soonest)} d`, discard };
  if (m.quantity === 0) return { level: 1, text: "empty", discard };
  return { level: 0, text: "ok", discard };
}

// Recommended kit items are medicines or supplies. Older config files have no "type": use the key.
const SUPPLY_KIT_KEYS = ["thermometer", "plasters", "gauze_tape", "saline"];
function kitItemType(k) { return k.type || (SUPPLY_KIT_KEYS.includes(k.key) ? "supply" : "medicine"); }
function kitName(id) { const k = state.data.kits.find((x) => x.id === id); return k ? k.name : "-"; }

function renderMedicines(view) {
  const kits = state.data.kits;
  const kitSel = kits.some((k) => k.id === state.medKit) ? state.medKit : null;   // null = all kits
  const inKit = state.data.medicines.filter((m) => kitSel == null || m.kit_id === kitSel);
  const onlyIssues = !!state.medIssues;
  const statuses = new Map(inKit.map((m) => [m.id, medicineStatus(m)]));
  const bad = inKit.filter((m) => statuses.get(m.id).level === 2).length;
  const soon = inKit.filter((m) => statuses.get(m.id).level === 1).length;
  const visible = onlyIssues ? inKit.filter((m) => statuses.get(m.id).level > 0) : inKit;
  const formLabel = (f) => (MEDICINE_FORMS.find((x) => x[0] === f) || ["", ""])[1];
  const today = isoDate(new Date());
  const leafletKeys = new Set(state.data.leaflets.map((l) => medKey(l.name)));
  const leafIcon = (m) => {
    const key = medKey(m.name), has = leafletKeys.has(key);
    return `<button class="leaf-btn${has ? "" : " none"}" data-leaflet-key="${esc(key)}"
      title="${has ? "Open its leaflet" : "No leaflet yet: find it in CIMA or add a photo"}">📄${has ? "" : "+"}</button>`;
  };

  const table = (rows, isMed) => `<div class="table-wrap"><table><thead><tr><th>Name</th>${kitSel == null ? "<th>Kit</th>" : ""}
      ${isMed ? "<th>For</th>" : ""}<th class="num">Qty</th><th>Expiry</th>${isMed ? "<th>Opened</th>" : ""}<th>Where</th><th>Status</th></tr></thead><tbody>
    ${rows.map((m) => {
      const st = statuses.get(m.id), c = m.child_id ? childById(m.child_id) : null;
      const detail = isMed ? [m.active_ingredient, m.strength, formLabel(m.form)].filter(Boolean).join(" · ") : "";
      return `<tr class="click" data-id="${m.id}"><td><b>${esc(m.name)}</b>${isMed ? leafIcon(m) : ""}${clipBadge("medicines", m.id)}${detail ? `<br><span class="muted" style="font-size:12px">${esc(detail)}</span>` : ""}</td>
        ${kitSel == null ? `<td>${esc(kitName(m.kit_id))}</td>` : ""}
        ${isMed ? `<td>${c ? `<span class="dot" style="background:${esc(childColor(c))}"></span> ${esc(c.name)}` : '<span class="muted">family</span>'}</td>` : ""}
        <td class="num">${m.quantity != null ? fmtNum(m.quantity, m.quantity % 1 ? 1 : 0) : ""} ${esc(m.unit || "")}</td>
        <td>${m.expiry_date ? esc(fmtDate(m.expiry_date)) : ""}</td>
        ${isMed ? `<td>${m.opened_date ? esc(fmtDate(m.opened_date)) : ""}${st.discard ? `<br><span class="muted" style="font-size:12px">use by ${esc(fmtDate(st.discard))}</span>` : ""}</td>` : ""}
        <td>${esc(m.location || "")}</td>
        <td><span class="badge ${st.level === 2 ? "hot" : st.level === 1 ? "warn" : ""}">${esc(st.text)}</span></td></tr>`;
    }).join("") || `<tr><td colspan="8" class="empty">${isMed ? "No medicines here yet." : "No supplies here yet."}</td></tr>`}
    </tbody></table></div>`;

  const kitRef = state.ref ? state.ref.home_kit : null;
  const kitPanel = kitRef ? `<div class="card"><h2>${esc(kitRef.title)}</h2>
      <p class="muted" style="font-size:13px">${kitSel == null ? "Checked against all kits together. Pick a kit above to check it alone." : `Checked against the kit <b>${esc(kitName(kitSel))}</b>.`} ${esc(kitRef.note)}</p>
      ${[["medicine", "Medicines"], ["supply", "Supplies and devices"]].map(([type, title]) => `<h3>${title}</h3>` +
        kitRef.items.filter((k) => kitItemType(k) === type).map((k) => {
          const have = inKit.filter((m) => m.kit_item === k.key && statuses.get(m.id).level < 2 && m.quantity !== 0);
          return `<div class="kit-item ${have.length ? "have" : "missing"}">
            <div class="row"><b>${have.length ? "✓" : "○"} ${esc(k.name)}</b><span class="spacer"></span>
            ${have.length ? "" : `<button class="btn" data-kit-item="${esc(k.key)}">+ Add</button>`}</div>
            <div class="muted" style="font-size:13px">${esc(k.purpose)} <span class="badge">${esc(k.source)}</span></div>
            ${have.length ? `<div style="font-size:13px">You have: ${have.map((m) => esc(m.name) + (m.expiry_date ? ` (exp. ${esc(fmtDate(m.expiry_date))})` : "") + (kitSel == null ? ` · ${esc(kitName(m.kit_id))}` : "")).join(", ")}</div>` : ""}
          </div>`;
        }).join("")).join("")}
      <p class="muted" style="font-size:12px">Sources: ${kitRef.sources.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a>`).join(" · ")}</p>
    </div>` : "";

  view.innerHTML = `<div class="row" style="margin-bottom:10px"><h2 style="margin:0">Kits</h2>
      <div class="chips"><button class="chip ${kitSel == null ? "active" : ""}" data-kitsel="">All kits</button>
      ${kits.map((k) => `<button class="chip ${k.id === kitSel ? "active" : ""}" data-kitsel="${k.id}">${esc(k.name)} <span class="muted">${state.data.medicines.filter((m) => m.kit_id === k.id).length}</span></button>`).join("")}
      <button class="chip" id="add-kit">+ New kit</button></div><span class="spacer"></span>
      ${kitSel != null ? `<button class="btn" id="edit-kit">Edit kit</button>` : ""}</div>
    <div class="med-layout"><div>
      <div class="card"><div class="row"><span>${bad ? `<span class="badge hot">${bad} expired / discard</span> ` : ""}${soon ? `<span class="badge warn">${soon} to check soon</span> ` : ""}
          <span class="muted">${inKit.length} items · warning ${setting("alerts.medicine_expiry_warning_days", 60)} days before expiry</span></span><span class="spacer"></span>
        <label class="muted" style="font-size:13px"><input type="checkbox" id="only-issues" ${onlyIssues ? "checked" : ""}> only to review</label></div></div>
      <div class="card"><div class="row"><h2 style="margin:0">Medicines</h2><span class="spacer"></span><button class="btn primary" data-add-cat="medicine">+ Medicine</button></div>
        ${table(visible.filter((m) => m.category !== "supply"), true)}
        <p class="muted" style="font-size:12px">Tip: add a photo of the box and of the leaflet's dosing table. Today: ${esc(fmtDate(today))}.</p></div>
      <div class="card"><div class="row"><h2 style="margin:0">Supplies and devices</h2><span class="spacer"></span><button class="btn primary" data-add-cat="supply">+ Supply</button></div>
        <p class="muted" style="font-size:13px;margin-top:4px">Thermometer, plasters, gauze, saline vials, tweezers...</p>
        ${table(visible.filter((m) => m.category === "supply"), false)}</div>
    </div><div>${kitPanel}</div></div>`;

  view.querySelectorAll("[data-kitsel]").forEach((b) => b.onclick = () => { state.medKit = b.dataset.kitsel ? Number(b.dataset.kitsel) : null; render(); });
  view.querySelector("#add-kit").onclick = () => openForm("kits", {});
  const ek = view.querySelector("#edit-kit");
  if (ek) ek.onclick = () => editRow("kits", kitSel);
  view.querySelector("#only-issues").onchange = (e) => { state.medIssues = e.target.checked; render(); };
  view.querySelectorAll("tr.click").forEach((tr) => tr.addEventListener("click", () => editRow("medicines", Number(tr.dataset.id))));
  view.querySelectorAll("[data-leaflet-key]").forEach((b) => b.addEventListener("click", (ev) => {
    ev.stopPropagation();          // the row itself opens the edit form
    state.leafletFocus = b.dataset.leafletKey;
    goTo("leaflets");
  }));
  const defaultKit = kitSel ?? kits[0]?.id;
  view.querySelectorAll("[data-add-cat]").forEach((b) => b.onclick = () => openForm("medicines", { category: b.dataset.addCat, kit_id: defaultKit }));
  view.querySelectorAll("[data-kit-item]").forEach((b) => b.addEventListener("click", () => {
    const item = kitRef.items.find((k) => k.key === b.dataset.kitItem);
    openForm("medicines", { kit_item: item.key, category: kitItemType(item), kit_id: defaultKit,
      name: item.key === "antipyretic" ? "" : item.name.split(" (")[0] });
  }));
}

// ---------------------------------------------------------------------------
// Timeline: growth crossed with fever, medicines, vaccines and events
// ---------------------------------------------------------------------------
function feverDays(childId) {
  const days = {};
  for (const r of state.data.fever_readings.filter((x) => x.child_id === childId)) {
    const d = (days[r.date] = days[r.date] || { date: r.date, max: null, readings: 0, doses: 0 });
    d.readings += 1;
    if (r.temperature_c != null) d.max = Math.max(d.max ?? 0, r.temperature_c);
    if (r.medication) d.doses += 1;
  }
  return Object.values(days).sort((a, b) => a.date.localeCompare(b.date));
}

// Group fever days and illness-type events into episodes (gap of 2 days or less joins them).
function illnessEpisodes(child) {
  const spans = [];
  for (const d of feverDays(child.id)) {
    if ((d.max != null && d.max >= 38) || d.doses) spans.push({ start: d.date, end: d.date, max: d.max, doses: d.doses, titles: [] });
  }
  for (const e of state.data.notes.filter((x) => x.child_id === child.id && ILLNESS_CATEGORIES.has(x.category))) {
    spans.push({ start: e.date, end: e.end_date || e.date, max: null, doses: 0, titles: [`${EVENT_ICON[e.category] || ""} ${e.title}`] });
  }
  spans.sort((a, b) => a.start.localeCompare(b.start));
  const episodes = [];
  for (const s of spans) {
    const last = episodes[episodes.length - 1];
    if (last && daysBetween(last.end, s.start) <= 2) {
      if (s.end > last.end) last.end = s.end;
      if (s.max != null) last.max = Math.max(last.max ?? 0, s.max);
      last.doses += s.doses;
      last.titles.push(...s.titles);
    } else {
      episodes.push({ ...s, titles: [...s.titles] });
    }
  }
  const weights = state.data.measurements.filter((m) => m.child_id === child.id && m.weight_kg != null);
  for (const ep of episodes) {
    const before = weights.filter((m) => m.date <= ep.start && daysBetween(m.date, ep.start) <= 60).pop();
    const after = weights.find((m) => m.date >= ep.end && daysBetween(ep.end, m.date) <= 60);
    ep.before = before; ep.after = after;
    if (before && after) {
      ep.deltaKg = after.weight_kg - before.weight_kg;
      const zb = percentileFor(child, "weight", before.date, before.weight_kg);
      const za = percentileFor(child, "weight", after.date, after.weight_kg);
      if (zb && za) ep.deltaZ = za.z - zb.z;
    }
  }
  return episodes;
}

function timelineSvg(child, start, end) {
  const W = 1000, L = 110, R = 16, T = 10;
  const zH = 150, lane = 30;
  const lanes = ["Fever (max °C)", "Medicine doses", "Vaccines", "Events"];
  const H = T + zH + 12 + lanes.length * lane + 26;
  const t0 = parseDate(start).getTime(), t1 = parseDate(end).getTime();
  const sx = (d) => L + ((parseDate(d).getTime() - t0) / (t1 - t0)) * (W - L - R);
  const inR = (d) => d >= start && d <= end;
  const color = esc(childColor(child));
  const out = [`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Timeline for ${esc(child.name)}">`];
  // month grid
  const m = parseDate(start); m.setDate(1); if (isoDate(m) < start) m.setMonth(m.getMonth() + 1);
  const months = Math.max(1, Math.round((t1 - t0) / (30.4 * 86400000)));
  const every = months > 24 ? 3 : months > 12 ? 2 : 1;
  for (let i = 0; isoDate(m) <= end; i++, m.setMonth(m.getMonth() + 1)) {
    const x = sx(isoDate(m));
    out.push(`<line class="grid" x1="${x}" x2="${x}" y1="${T}" y2="${H - 22}"/>`);
    if (i % every === 0) out.push(`<text x="${x}" y="${H - 8}" text-anchor="middle">${esc(m.toLocaleDateString(undefined, { month: "short", year: "2-digit" }))}</text>`);
  }
  // z-score panel
  const zTop = T, zBot = T + zH;
  const zmin = -3, zmax = 3;
  const sy = (z) => zBot - ((Math.max(zmin, Math.min(zmax, z)) - zmin) / (zmax - zmin)) * zH;
  for (const c of CURVES) {
    out.push(`<line x1="${L}" x2="${W - R}" y1="${sy(c.z)}" y2="${sy(c.z)}" class="${c.z === 0 ? "p50" : "pctl"}"/>`,
      `<text class="label" x="${L - 6}" y="${sy(c.z) + 3}" text-anchor="end">P${c.p}</text>`);
  }
  out.push(`<text x="6" y="${zTop + 12}" style="font-weight:600">Growth percentile</text>`);
  for (const [measure, dash] of [["weight", ""], ["height", "5 4"]]) {
    const field = MEASURE_INFO[measure].field;
    const pts = state.data.measurements.filter((r) => r.child_id === child.id && r[field] != null && inR(r.date))
      .map((r) => ({ r, p: percentileFor(child, measure, r.date, r[field]) })).filter((x) => x.p);
    if (pts.length > 1) out.push(`<path fill="none" stroke="${color}" stroke-width="2" ${dash ? `stroke-dasharray="${dash}"` : ""} d="${pts.map((x, i) => `${i ? "L" : "M"}${sx(x.r.date).toFixed(1)},${sy(x.p.z).toFixed(1)}`).join("")}"/>`);
    for (const x of pts) out.push(`<circle cx="${sx(x.r.date)}" cy="${sy(x.p.z)}" r="3.5" fill="${measure === "weight" ? color : "#fff"}" stroke="${color}" stroke-width="1.5"><title>${esc(fmtDate(x.r.date))} · ${measure} ${fmtNum(x.r[field], MEASURE_INFO[measure].digits)} ${MEASURE_INFO[measure].unit} · ${esc(fmtPct(x.p))}</title></circle>`);
  }
  // lanes
  const laneY = (i) => zBot + 12 + i * lane;
  lanes.forEach((name, i) => {
    out.push(`<rect x="${L}" y="${laneY(i)}" width="${W - L - R}" height="${lane - 4}" fill="${i % 2 ? "#fafaf7" : "#f4f3ee"}"/>`,
      `<text x="6" y="${laneY(i) + 17}">${esc(name)}</text>`);
  });
  const dayW = Math.max(3, (W - L - R) / ((t1 - t0) / 86400000));
  for (const d of feverDays(child.id).filter((x) => inR(x.date))) {
    const temp = d.max ?? 37;
    const k = Math.max(0, Math.min(1, (temp - 37) / 3));
    out.push(`<rect x="${sx(d.date) - dayW / 2}" y="${laneY(0) + 2}" width="${dayW}" height="${lane - 8}" fill="rgb(${208},${Math.round(160 - 90 * k)},${Math.round(120 - 80 * k)})"><title>${esc(fmtDate(d.date))} · max ${d.max != null ? fmtNum(d.max, 1) + " °C" : "-"} · ${d.readings} reading(s)</title></rect>`);
  }
  for (const r of state.data.fever_readings.filter((x) => x.child_id === child.id && x.medication && inR(x.date))) {
    out.push(`<circle cx="${sx(r.date)}" cy="${laneY(1) + lane / 2 - 2}" r="3.5" fill="#3a64b0"><title>${esc(fmtDate(r.date))} ${esc(r.time)} · ${esc(r.medication)} ${esc(r.dose || "")}</title></circle>`);
  }
  for (const t of state.data.treatments.filter((x) => x.child_id === child.id)) {
    for (const d of state.data.treatment_doses.filter((x) => x.treatment_id === t.id && inR(x.date))) {
      out.push(`<circle cx="${sx(d.date)}" cy="${laneY(1) + lane / 2 - 2}" r="3.5" fill="#2f6f5e"><title>${esc(fmtDate(d.date))} ${esc(d.time)} · ${esc(t.medicine)} ${esc(t.dose || "")} (treatment)</title></circle>`);
    }
  }
  for (const v of state.data.vaccines.filter((x) => x.child_id === child.id && inR(x.date))) {
    out.push(`<text x="${sx(v.date)}" y="${laneY(2) + 19}" text-anchor="middle" style="font-size:14px;${v.status === "scheduled" ? "opacity:.45" : ""}">💉<title>${esc(fmtDate(v.date))} · ${esc(v.vaccine)} ${esc(v.dose || "")} (${esc(v.status)})</title></text>`);
  }
  for (const e of state.data.notes.filter((x) => x.child_id === child.id && (inR(x.date) || (x.end_date && x.end_date >= start && x.date <= end)))) {
    if (e.end_date && e.end_date !== e.date) {
      const x0 = sx(e.date < start ? start : e.date), x1 = sx(e.end_date > end ? end : e.end_date);
      out.push(`<rect x="${x0}" y="${laneY(3) + 20}" width="${Math.max(2, x1 - x0)}" height="4" fill="${ILLNESS_CATEGORIES.has(e.category) ? "#d0582c" : "#8a6d1f"}"/>`);
    }
    out.push(`<text x="${sx(e.date < start ? start : e.date)}" y="${laneY(3) + 17}" text-anchor="middle" style="font-size:14px">${EVENT_ICON[e.category] || "✎"}<title>${esc(fmtDate(e.date))}${e.end_date ? " → " + esc(fmtDate(e.end_date)) : ""} · ${esc(eventLabel(e.category))}: ${esc(e.title)}</title></text>`);
  }
  out.push("</svg>");
  return out.join("");
}

function renderTimeline(view) {
  const range = state.tlRange || "12";
  const today = isoDate(new Date());
  const kids = visibleChildren();
  const startFor = (c) => range === "all" ? c.birth_date : (() => { const s = addMonths(today, -Number(range)); return s < c.birth_date ? c.birth_date : s; })();
  const end = addDays(today, 7);
  view.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 style="margin:0">Timeline</h2><span class="spacer"></span>
      ${[["3", "3 months"], ["6", "6 months"], ["12", "12 months"], ["24", "2 years"], ["all", "Since birth"]].map(([k, l]) =>
        `<button class="chip ${range === k ? "active" : ""}" data-range="${k}">${l}</button>`).join("")}</div>` +
    kids.map((c) => {
      const start = startFor(c);
      const eps = illnessEpisodes(c).filter((e) => e.end >= start).reverse();
      const months = [];
      for (let i = 11; i >= 0; i--) {
        const mStart = addMonths(today.slice(0, 8) + "01", -i), mEnd = addDays(addMonths(mStart, 1), -1);
        const inM = (d) => d >= mStart && d <= mEnd;
        const ev = state.data.notes.filter((e) => e.child_id === c.id && inM(e.date));
        months.push({ label: parseDate(mStart).toLocaleDateString(undefined, { month: "short", year: "2-digit" }),
          fever: feverDays(c.id).filter((d) => inM(d.date) && d.max != null && d.max >= 38).length,
          ill: ev.filter((e) => ILLNESS_CATEGORIES.has(e.category)).length,
          doctor: ev.filter((e) => ["doctor_visit", "checkup", "emergency"].includes(e.category)).length,
          vacc: state.data.vaccines.filter((v) => v.child_id === c.id && v.status === "given" && inM(v.date)).length,
          tooth: ev.filter((e) => e.category === "tooth").length,
          absence: state.data.notes.filter((e) => e.child_id === c.id && e.category === "absence").reduce((n, e) => {
            const a = e.date > mStart ? e.date : mStart, b = (e.end_date || e.date) < mEnd ? (e.end_date || e.date) : mEnd;
            return n + (b >= a ? daysBetween(a, b) + 1 : 0);
          }, 0) });
      }
      return `<section><h2 style="margin:8px 0"><span class="dot" style="background:${esc(childColor(c))}"></span> ${esc(c.name)}
          <span class="muted">· ${esc(ageLabel(c, today))}</span></h2>
        <div class="card">${timelineSvg(c, start, end)}
          <p class="muted" style="font-size:12px;margin:6px 0 0">Top: weight (solid, filled dots) and height (dashed, hollow dots) as WHO percentile. Lanes: fever days coloured by maximum temperature, medicine doses (blue: from fever readings, green: treatments), vaccines (faded = scheduled), events (bar = several days). Hover for details.</p></div>
        <div class="card table-wrap"><h3 style="margin-top:0">Illness episodes and weight</h3>
          <table><thead><tr><th>From</th><th>To</th><th class="num">Days</th><th class="num">Max °C</th><th class="num">Doses</th><th>Events</th>
            <th>Weight before</th><th>Weight after</th><th class="num">Change</th></tr></thead><tbody>
          ${eps.map((e) => `<tr><td>${esc(fmtDate(e.start))}</td><td>${esc(fmtDate(e.end))}</td><td class="num">${daysBetween(e.start, e.end) + 1}</td>
            <td class="num ${e.max >= 38 ? "hot" : ""}">${e.max != null ? fmtNum(e.max, 1) : ""}</td><td class="num">${e.doses || ""}</td>
            <td>${esc(e.titles.join(", "))}</td>
            <td>${e.before ? `${fmtNum(e.before.weight_kg, 2)} kg <span class="muted">(${esc(fmtDate(e.before.date))})</span>` : '<span class="muted">none in 60 d</span>'}</td>
            <td>${e.after ? `${fmtNum(e.after.weight_kg, 2)} kg <span class="muted">(${esc(fmtDate(e.after.date))})</span>` : '<span class="muted">none in 60 d</span>'}</td>
            <td class="num">${e.deltaKg != null ? `${e.deltaKg >= 0 ? "+" : ""}${fmtNum(e.deltaKg, 2)} kg${e.deltaZ != null ? `<br><span class="muted">z ${e.deltaZ >= 0 ? "+" : ""}${e.deltaZ.toFixed(2)}</span>` : ""}` : ""}</td></tr>`).join("") ||
            '<tr><td colspan="9" class="empty">No episodes in this period (fever days of 38 °C or more, doses, or illness events).</td></tr>'}
          </tbody></table>
          <p class="muted" style="font-size:12px">An episode joins fever days (38 °C or more, or a medicine dose) and illness-type events that are 2 days apart or less. Weight before: last weighing up to 60 days before; after: first weighing up to 60 days after. This only puts your records side by side; it does not show cause and effect.</p></div>
        <div class="card table-wrap"><h3 style="margin-top:0">Last 12 months</h3>
          <table><thead><tr><th>Month</th>${months.map((m) => `<th class="num">${esc(m.label)}</th>`).join("")}</tr></thead><tbody>
          ${[["fever", "Fever days ≥38 °C"], ["ill", "Illness events"], ["doctor", "Doctor / check-up / A&E"], ["vacc", "Vaccines given"], ["tooth", "Teeth"], ["absence", "Absence days (nursery / school)"]].map(([k, l]) =>
            `<tr><td>${l}</td>${months.map((m) => `<td class="num">${m[k] || ""}</td>`).join("")}</tr>`).join("")}
          </tbody></table></div></section>`;
    }).join("");
  view.querySelectorAll("[data-range]").forEach((b) => b.addEventListener("click", () => { state.tlRange = b.dataset.range; render(); }));
}

// ---------------------------------------------------------------------------
// Reminders and automatic alerts (banner shown above every tab)
// ---------------------------------------------------------------------------
const REPEAT_LABEL = { none: "once", weekly: "every week", monthly: "every month", yearly: "every year" };
const SUGGESTED_REMINDERS = [
  { title: "Download a backup", repeat: "monthly", text: "Children & backup → Download backup, and copy it outside this computer." },
  { title: "Review medicines at home", repeat: "monthly", text: "Home > Kits > only to review. Take expired ones to the pharmacy collection point." },
  { title: "Review vaccine guide data", repeat: "yearly", text: "RUNBOOK section 9: check calendar, CVI phones and fees against the official pages." },
  { title: "Check passports / ID before travelling", repeat: "none", text: "Expiry dates of passports and ID cards; visa requirements for China." },
  { title: "Test restoring a backup", repeat: "none", text: "RUNBOOK section 5.5." },
];

function suggestedReminders() {
  const list = setting("suggested_reminders", SUGGESTED_REMINDERS);
  return Array.isArray(list) ? list.filter((r) => r && r.title) : SUGGESTED_REMINDERS;
}
function nextDate(dateStr, repeat) {
  if (repeat === "weekly") return addDays(dateStr, 7);
  if (repeat === "monthly") return addMonths(dateStr, 1);
  if (repeat === "yearly") return addMonths(dateStr, 12);
  return null;
}
function activeReminders() {
  const today = isoDate(new Date());
  const now = nowTime();
  return state.data.reminders.filter((r) => !r.done_at && (r.show_from < today || (r.show_from === today && (!r.show_time || r.show_time <= now))) &&
    (r.child_id == null || state.childId == null || r.child_id === state.childId));
}
function dismissedUntil(key) {
  const d = state.data.dismissals.find((x) => x.key === key);
  return d && d.until >= isoDate(new Date());
}
function autoAlerts() {
  const today = isoDate(new Date());
  const out = [];
  for (const m of state.data.medicines) {
    const st = medicineStatus(m);
    const end = [m.expiry_date, st.discard].filter(Boolean).sort()[0];
    if (!end) continue;
    if (st.level === 2) out.push({ key: `med-expired-${m.id}-${end}`, icon: m.category === "supply" ? "🩹" : "💊", level: 2,
      text: `${m.name}: ${st.text === "expired" ? "expired on " + fmtDate(m.expiry_date) : "opened more than " + m.use_within_days + " days ago"}`, open: ["medicines", m.id] });
    else if (daysBetween(today, end) <= setting("alerts.medicine_expiry_alert_days", 30)) out.push({ key: `med-soon-${m.id}-${end}`, icon: m.category === "supply" ? "🩹" : "💊", level: 1,
      text: `${m.name}: use or replace before ${fmtDate(end)}`, open: ["medicines", m.id] });
  }
  for (const v of forVisible(state.data.vaccines).filter((x) => x.status === "scheduled")) {
    const c = childById(v.child_id), days = daysBetween(today, v.date);
    if (days > setting("alerts.vaccine_alert_days", 7)) continue;
    out.push({ key: `vac-${v.id}-${v.date}`, icon: "💉", level: days < 0 ? 2 : 1,
      text: `${c.name}: ${v.vaccine}${v.dose ? " (" + v.dose + ")" : ""} ${days < 0 ? "was scheduled for " + fmtDate(v.date) + " - record it or change the date" : days === 0 ? "is today" : "on " + fmtDate(v.date)}`,
      open: ["vaccines", v.id] });
  }
  for (const t of forVisible(state.data.treatments)) {
    const st = treatmentState(t), c = childById(t.child_id);
    if (st.finished || st.dueIn == null || st.dueIn > setting("alerts.treatment_dose_alert_minutes", 30) * 60000) continue;
    out.push({ key: `trt-${t.id}-${st.next.getTime()}`, icon: "💊", level: st.dueIn < -15 * 60000 ? 2 : 1, treatment: t,
      text: `${c.name}: ${t.medicine}${t.dose ? " " + t.dose : ""} ${st.dueIn <= 0 ? "due since" : "due at"} ${fmtDateTime(st.next)}`, open: ["treatments", t.id] });
  }
  for (const d of state.data.documents.filter((x) => x.expiry_date)) {
    const left = daysBetween(today, d.expiry_date);
    if (left > setting("alerts.document_expiry_alert_days", 90)) continue;
    out.push({ key: `doc-${d.id}-${d.expiry_date}`, icon: "🪪", level: left < 0 ? 2 : 1,
      text: `${docLabel(d.doc_type)} of ${docOwner(d)} ${left < 0 ? "expired on" : "expires on"} ${fmtDate(d.expiry_date)}`, open: ["documents", d.id] });
  }
  return out.filter((a) => a.treatment || !dismissedUntil(a.key));
}

function renderAlerts() {
  const box = document.getElementById("alerts");
  if (!box) return;
  const today = isoDate(new Date());
  const rem = activeReminders().map((r) => {
    const c = r.child_id ? childById(r.child_id) : null;
    const overdue = r.due_date && r.due_date < today;
    return { kind: "rem", r, level: overdue ? 2 : 1, html: `🔔 <b>${esc(r.title)}</b>${c ? ` <span class="muted">· ${esc(c.name)}</span>` : ""}
      ${r.due_date ? `<span class="badge ${overdue ? "hot" : ""}">${overdue ? "overdue since" : "due"} ${esc(fmtDate(r.due_date))}</span>` : ""}
      ${r.repeat !== "none" ? `<span class="badge">${esc(REPEAT_LABEL[r.repeat])}</span>` : ""}${clipBadge("reminders", r.id)}
      ${r.text ? `<br><span class="muted">${esc(r.text)}</span>` : ""}` };
  });
  const auto = autoAlerts().map((a) => ({ kind: "auto", a, level: a.level, html: `${a.icon} ${esc(a.text)}` }));
  const cfgErr = (state.configErrors || []).map((e) => ({ kind: "cfg", level: 3,
    html: `⚙ <b>Configuration file config/${esc(e.file)}</b>: ${esc(e.error)}. Fix the file and reload the page.` }));
  const all = cfgErr.concat(rem.concat(auto).sort((x, y) => y.level - x.level));
  const addBtn = `<div class="row alerts-head"><span class="spacer"></span><button class="btn" id="add-notification">🔔 + Notification</button></div>`;
  if (!all.length) { box.innerHTML = addBtn; box.querySelector("#add-notification").onclick = () => openForm("reminders", {}); return; }
  const limit = state.alertsExpanded ? all.length : 3;
  box.innerHTML = addBtn + `<div class="alerts">${all.slice(0, limit).map((x, i) => `<div class="alert ${x.level >= 2 ? "hot" : ""}">
      <div class="alert-text">${x.html}</div><div class="alert-actions">
      ${x.kind === "cfg" ? "" : x.kind === "rem" ? `<button class="btn" data-done="${x.r.id}">${x.r.repeat !== "none" ? "Done → next" : "Done"}</button>
        <button class="btn" data-snooze="${x.r.id}|1">Tomorrow</button><button class="btn" data-snooze="${x.r.id}|7">+1 week</button>
        <button class="btn" data-edit-rem="${x.r.id}">Edit</button>` :
        x.a.treatment ? `<button class="btn primary" data-given="${i}">✓ Given now</button><button class="btn" data-open="${i}">Open</button>` :
        `<button class="btn" data-open="${i}">Open</button><button class="btn" data-hide="${i}">Hide ${setting("alerts.hide_alert_days", 30)} days</button>`}
      </div></div>`).join("")}
    ${all.length > 3 ? `<button class="linkish" id="alerts-more">${state.alertsExpanded ? "Show fewer" : `Show all ${all.length} reminders`}</button>` : ""}</div>`;
  const shown = all.slice(0, limit);
  const refresh = async () => { await loadAll(); render(); };
  box.querySelectorAll("[data-done]").forEach((b) => b.onclick = async () => {
    const r = state.data.reminders.find((x) => x.id === Number(b.dataset.done));
    if (r.repeat === "none") await api("PUT", `/api/reminders/${r.id}`, { done_at: today });
    else {
      let from = r.show_from, due = r.due_date;
      do { from = nextDate(from, r.repeat); due = due ? nextDate(due, r.repeat) : null; } while (from <= today);
      await api("PUT", `/api/reminders/${r.id}`, { show_from: from, due_date: due });
    }
    refresh();
  });
  box.querySelectorAll("[data-snooze]").forEach((b) => b.onclick = async () => {
    const [id, days] = b.dataset.snooze.split("|").map(Number);
    const r = state.data.reminders.find((x) => x.id === id);
    const from = addDays(today, days);
    await api("PUT", `/api/reminders/${id}`, { show_from: from, due_date: r.due_date && r.due_date < from ? from : r.due_date });
    refresh();
  });
  box.querySelectorAll("[data-edit-rem]").forEach((b) => b.onclick = () => editRow("reminders", Number(b.dataset.editRem)));
  box.querySelectorAll("[data-open]").forEach((b) => b.onclick = () => {
    const [res, id] = shown[Number(b.dataset.open)].a.open;
    if (res === "treatments") goTo("treatments");
    else editRow(res, id);
  });
  box.querySelectorAll("[data-hide]").forEach((b) => b.onclick = async () => {
    await api("POST", "/api/dismissals", { key: shown[Number(b.dataset.hide)].a.key, until: addDays(today, setting("alerts.hide_alert_days", 30)) });
    refresh();
  });
  box.querySelectorAll("[data-given]").forEach((b) => b.onclick = () => giveDoseNow(shown[Number(b.dataset.given)].a.treatment));
  box.querySelector("#add-notification").onclick = () => openForm("reminders", {});
  const more = box.querySelector("#alerts-more");
  if (more) more.onclick = () => { state.alertsExpanded = !state.alertsExpanded; renderAlerts(); };
}

function renderReminders(view) {
  const today = isoDate(new Date());
  const list = state.data.reminders.filter((r) => r.child_id == null || state.childId == null || r.child_id === state.childId);
  const groups = [
    ["Showing now", list.filter((r) => activeReminders().includes(r))],
    ["Upcoming (will appear on their date)", list.filter((r) => !r.done_at && !activeReminders().includes(r))],
    ["Done", list.filter((r) => r.done_at).slice().reverse()],
  ];
  const row = (r) => {
    const c = r.child_id ? childById(r.child_id) : null;
    return `<tr class="click" data-id="${r.id}"><td><b>${esc(r.title)}</b>${clipBadge("reminders", r.id)}${r.text ? `<br><span class="muted" style="font-size:12px">${esc(r.text)}</span>` : ""}</td>
      <td>${c ? `<span class="dot" style="background:${esc(childColor(c))}"></span> ${esc(c.name)}` : '<span class="muted">family</span>'}</td>
      <td>${esc(fmtDate(r.show_from))}${r.show_time ? " " + esc(r.show_time) : ""}</td><td>${r.due_date ? esc(fmtDate(r.due_date)) : ""}</td><td>${esc(REPEAT_LABEL[r.repeat])}</td>
      <td>${r.done_at ? esc(fmtDate(r.done_at)) : ""}</td></tr>`;
  };
  view.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 style="margin:0">Reminders</h2><span class="spacer"></span>
      <button class="btn primary" id="add-rem">+ Reminder</button></div>
    <p class="muted">A reminder (notification) appears at the top of every tab from its "show from" date and time until you mark it done; use "Now" to show it straight away. Repeating reminders jump to the next date when you mark them done. Added automatically: medicines expiring within ${setting("alerts.medicine_expiry_alert_days", 30)} days, scheduled vaccines within ${setting("alerts.vaccine_alert_days", 7)} days or overdue, treatment doses due within ${setting("alerts.treatment_dose_alert_minutes", 30)} minutes, and documents expiring within ${setting("alerts.document_expiry_alert_days", 90)} days.</p>
    ${groups.map(([title, rows]) => `<div class="card table-wrap"><h3 style="margin-top:0">${esc(title)} <span class="muted">(${rows.length})</span></h3>
      <table><thead><tr><th>Reminder</th><th>For</th><th>Show from</th><th>Due</th><th>Repeat</th><th>Done</th></tr></thead><tbody>
      ${rows.map(row).join("") || '<tr><td colspan="6" class="empty">None.</td></tr>'}</tbody></table></div>`).join("")}
    <div class="card"><h3 style="margin-top:0">Suggested reminders</h3><div class="row">
      ${suggestedReminders().map((s, i) => `<button class="btn" data-suggest="${i}">+ ${esc(s.title)}</button>`).join("")}</div></div>`;
  view.querySelector("#add-rem").onclick = () => openForm("reminders", {});
  view.querySelectorAll("tr.click").forEach((tr) => tr.addEventListener("click", () => editRow("reminders", Number(tr.dataset.id))));
  view.querySelectorAll("[data-suggest]").forEach((b) => b.addEventListener("click", () => openForm("reminders", { ...suggestedReminders()[Number(b.dataset.suggest)] })));
}

// ---------------------------------------------------------------------------
// Report: printable summary per child, saved as PDF with the browser's print dialog
// ---------------------------------------------------------------------------
const REPORT_SECTIONS = [
  ["profile", "Profile and contacts"], ["growth", "Growth charts"], ["measurements", "Measurements table"],
  ["timeline", "Timeline"], ["vaccines", "Vaccines"], ["fever", "Fever readings"], ["episodes", "Illness episodes"],
  ["events", "Events"], ["treatments", "Treatments"], ["foods", "Foods and reactions"], ["documents", "Documents"],
  ["medicines", "Medicines for this child"], ["photos", "Photos (attachments)"],
];

function renderReport(view) {
  const kids = state.data.children;
  const today = isoDate(new Date());
  const opt = state.report || (state.report = { childId: state.childId ?? kids[0].id, from: "", to: today,
    sections: Object.fromEntries(REPORT_SECTIONS.map(([k]) => [k, true])) });
  if (!childById(opt.childId)) opt.childId = kids[0].id;
  const c = childById(opt.childId);
  const from = opt.from || c.birth_date, to = opt.to || today;
  const inR = (d) => d >= from && d <= to;
  const sec = opt.sections;

  const chosen = REPORT_SECTIONS.filter(([k]) => sec[k]).map(([, l]) => l);
  const controls = `<div class="card no-print"><div class="row">
      <h2 style="margin:0">Report · ${esc(c.name)}</h2><span class="muted">${esc(fmtDate(from))} – ${esc(fmtDate(to))}</span><span class="spacer"></span>
      <button class="btn" id="r-choose">Choose content…</button>
      <button class="btn primary" id="print">🖨 Generate PDF</button></div>
    <p class="muted" style="font-size:12px;margin:8px 0 0">Included: ${esc(chosen.join(", ") || "nothing")}. Below is the preview. In the print dialog choose "Save as PDF"; turn off "Headers and footers" for a cleaner page.</p></div>
    <dialog id="report-dialog" class="no-print"><form method="dialog" id="report-form">
      <h2>What goes in the report?</h2>
      <div class="field"><label>Child</label><select name="child">${kids.map((k) => `<option value="${k.id}" ${k.id === c.id ? "selected" : ""}>${esc(k.name)}</option>`).join("")}</select></div>
      <div class="field-pair"><div class="field"><label>From</label><input type="date" name="from" value="${esc(from)}"></div>
        <div class="field"><label>To</label><input type="date" name="to" value="${esc(to)}"></div></div>
      <div class="row" style="margin-bottom:8px"><button type="button" class="btn" data-range="12">Last 12 months</button>
        <button type="button" class="btn" data-range="all">Since birth</button></div>
      <div class="row" style="margin-bottom:6px"><b>Sections</b><span class="spacer"></span>
        <button type="button" class="linkish" id="r-all">Select all</button> · <button type="button" class="linkish" id="r-none">Select none</button></div>
      <div class="r-checks">${REPORT_SECTIONS.map(([k, l]) => `<label><input type="checkbox" name="sec" value="${k}" ${sec[k] ? "checked" : ""}> ${esc(l)}</label>`).join("")}</div>
      <p class="error" id="r-error"></p>
      <div class="dialog-actions"><button type="button" class="btn" id="r-cancel">Cancel</button><span class="spacer"></span>
        <button type="button" class="btn" id="r-preview">Preview</button>
        <button type="submit" class="btn primary">🖨 Generate PDF</button></div>
    </form></dialog>`;

  const block = (title, body) => `<section class="r-block"><h2>${esc(title)}</h2>${body}</section>`;
  const parts = [];
  parts.push(`<header class="r-head"><div><h1>Health report · ${esc(c.name)}</h1>
      <div>Born ${esc(fmtDate(c.birth_date))} · ${c.sex === "male" ? "boy" : "girl"} · age ${esc(ageLabel(c, today))}</div>
      <div class="muted">Period ${esc(fmtDate(from))} – ${esc(fmtDate(to))} · generated ${esc(fmtDate(today))}</div></div></header>`);

  if (sec.profile) {
    const rows = [["Blood type", c.blood_type], ["Allergies", c.allergies], ["Health card", c.health_card],
      ["Paediatrician", c.paediatrician], ["Health centre", c.health_centre], ["Notes", c.notes]].filter((r) => r[1]);
    parts.push(block("Profile and contacts", rows.length ? `<table><tbody>${rows.map(([k, v]) => `<tr><th style="width:180px">${k}</th><td>${esc(v)}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">No profile details recorded.</p>'));
  }
  const meas = state.data.measurements.filter((r) => r.child_id === c.id && inR(r.date));
  if (sec.growth) {
    const head = meas.some((r) => r.head_cm != null) && ageYears(c, from) <= 5;
    parts.push(block("Growth (WHO percentiles)", `<div class="r-charts">${growthChart(c, "weight")}${growthChart(c, "height")}${head ? growthChart(c, "head") : ""}</div>`));
  }
  if (sec.measurements) {
    parts.push(block("Measurements", meas.length ? `<table><thead><tr><th>Date</th><th>Age</th><th class="num">Weight (kg)</th><th>Percentile</th><th class="num">Height (cm)</th><th>Percentile</th><th class="num">Head (cm)</th><th>Notes</th></tr></thead><tbody>
      ${meas.map((r) => `<tr><td>${esc(fmtDate(r.date))}</td><td>${esc(ageLabel(c, r.date))}</td><td class="num">${fmtNum(r.weight_kg, 2)}</td><td>${fmtPct(percentileFor(c, "weight", r.date, r.weight_kg))}</td>
        <td class="num">${fmtNum(r.height_cm, 1)}</td><td>${fmtPct(percentileFor(c, "height", r.date, r.height_cm))}</td><td class="num">${fmtNum(r.head_cm, 1)}</td><td>${esc(r.notes)}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">No measurements in this period.</p>'));
  }
  if (sec.timeline) parts.push(block("Timeline", timelineSvg(c, from, to < from ? from : to)));
  if (sec.vaccines) {
    const vs = state.data.vaccines.filter((v) => v.child_id === c.id && inR(v.date));
    parts.push(block("Vaccines", vs.length ? `<table><thead><tr><th>Date</th><th>Age</th><th>Vaccine</th><th>Dose</th><th>Status</th><th>Lot</th><th>Place</th><th>Notes</th></tr></thead><tbody>
      ${vs.map((v) => `<tr><td>${esc(fmtDate(v.date))}</td><td>${esc(ageLabel(c, v.date))}</td><td>${esc(v.vaccine)}</td><td>${esc(v.dose)}</td><td>${esc(v.status)}</td><td>${esc(v.lot)}</td><td>${esc(v.place)}</td><td>${esc(v.notes)}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">No vaccines in this period.</p>'));
  }
  if (sec.episodes) {
    const eps = illnessEpisodes(c).filter((e) => e.end >= from && e.start <= to);
    parts.push(block("Illness episodes", eps.length ? `<table><thead><tr><th>From</th><th>To</th><th class="num">Days</th><th class="num">Max °C</th><th class="num">Doses</th><th>Events</th><th>Weight before → after</th></tr></thead><tbody>
      ${eps.map((e) => `<tr><td>${esc(fmtDate(e.start))}</td><td>${esc(fmtDate(e.end))}</td><td class="num">${daysBetween(e.start, e.end) + 1}</td><td class="num">${e.max != null ? fmtNum(e.max, 1) : ""}</td><td class="num">${e.doses || ""}</td>
        <td>${esc(e.titles.join(", "))}</td><td>${e.before ? fmtNum(e.before.weight_kg, 2) : "–"} → ${e.after ? fmtNum(e.after.weight_kg, 2) : "–"} kg${e.deltaKg != null ? ` (${e.deltaKg >= 0 ? "+" : ""}${fmtNum(e.deltaKg, 2)})` : ""}</td></tr>`).join("")}</tbody></table>
      <p class="muted" style="font-size:11px">Episode = fever days of 38 °C or more (or with a dose) and illness events less than 3 days apart. Weights: last within 60 days before, first within 60 days after.</p>` : '<p class="muted">No illness episodes in this period.</p>'));
  }
  if (sec.fever) {
    const fr = state.data.fever_readings.filter((r) => r.child_id === c.id && inR(r.date));
    parts.push(block("Fever readings", fr.length ? `<table><thead><tr><th>Date</th><th>Time</th><th class="num">°C</th><th>Medicine</th><th>Amount</th><th>Notes</th></tr></thead><tbody>
      ${fr.map((r) => `<tr><td>${esc(fmtDate(r.date))}</td><td>${esc(r.time)}</td><td class="num">${fmtNum(r.temperature_c, 1)}</td><td>${esc(r.medication)}</td><td>${esc(r.dose)}</td><td>${esc(r.notes)}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">No fever readings in this period.</p>'));
  }
  if (sec.events) {
    const ev = state.data.notes.filter((e) => e.child_id === c.id && (inR(e.date) || (e.end_date && e.end_date >= from && e.date <= to)));
    parts.push(block("Events", ev.length ? `<table><thead><tr><th>Date</th><th>Time</th><th>Type</th><th>Title</th><th>Details</th></tr></thead><tbody>
      ${ev.map((e) => `<tr><td>${esc(fmtDate(e.date))}${e.end_date && e.end_date !== e.date ? " → " + esc(fmtDate(e.end_date)) : ""}</td><td>${esc(e.time || "")}</td><td>${esc(eventLabel(e.category))}</td><td>${esc(e.title)}</td><td style="white-space:pre-wrap">${esc(e.text)}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">No events in this period.</p>'));
  }
  if (sec.treatments) {
    const ts = state.data.treatments.filter((t) => t.child_id === c.id && t.start_date <= to && (t.stopped_on || "9999") >= from);
    parts.push(block("Treatments", ts.length ? `<table><thead><tr><th>Start</th><th>Medicine</th><th>Dose</th><th>Every</th><th>Days</th><th>Doses given</th><th>Reason</th></tr></thead><tbody>
      ${ts.map((t) => { const st = treatmentState(t); return `<tr><td>${esc(fmtDate(t.start_date))} ${esc(t.start_time)}</td><td>${esc(t.medicine)}</td><td>${esc(t.dose)}</td>
        <td>${fmtNum(t.interval_hours, t.interval_hours % 1 ? 1 : 0)} h</td><td>${t.duration_days != null ? fmtNum(t.duration_days, t.duration_days % 1 ? 1 : 0) : ""}</td>
        <td>${st.doses.length}${st.expected != null ? " of " + st.expected : ""}</td><td>${esc(t.reason)}</td></tr>`; }).join("")}</tbody></table>` : '<p class="muted">No treatments in this period.</p>'));
  }
  if (sec.foods) {
    const fs = state.data.foods.filter((f) => f.child_id === c.id && inR(f.date));
    const reacted = state.data.foods.filter((f) => f.child_id === c.id && f.reaction !== "none");
    parts.push(block("Foods and reactions", (reacted.length ? `<p><b>Reactions recorded (all dates):</b> ${reacted.map((f) => `${esc(f.food)} (${esc(REACTION_LABEL[f.reaction])}, ${esc(fmtDate(f.date))})`).join("; ")}</p>` : "") +
      (fs.length ? `<table><thead><tr><th>Date</th><th>Food</th><th>Allergen</th><th>Reaction</th><th>Details</th></tr></thead><tbody>
      ${fs.map((f) => `<tr><td>${esc(fmtDate(f.date))}</td><td>${esc(f.food)}</td><td>${f.allergen ? esc((ALLERGENS.find((a) => a[0] === f.allergen) || ["", f.allergen])[1]) : ""}</td><td>${esc(REACTION_LABEL[f.reaction])}</td><td>${esc(f.reaction_notes)}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">No foods recorded in this period.</p>')));
  }
  if (sec.documents) {
    const ds = state.data.documents.filter((d) => d.child_id === c.id);
    parts.push(block("Documents", ds.length ? `<table><thead><tr><th>Document</th><th>Number</th><th>Issued</th><th>Expires</th></tr></thead><tbody>
      ${ds.map((d) => `<tr><td>${esc(docLabel(d.doc_type))}</td><td>${esc(d.number)}</td><td>${d.issued_on ? esc(fmtDate(d.issued_on)) : ""}</td><td>${d.expiry_date ? esc(fmtDate(d.expiry_date)) : ""}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">No documents for this child.</p>'));
  }
  if (sec.medicines) {
    const ms = state.data.medicines.filter((m) => m.child_id === c.id && m.category !== "supply");
    parts.push(block("Medicines for this child", ms.length ? `<table><thead><tr><th>Name</th><th>Active ingredient</th><th>Strength</th><th>Expiry</th><th>Notes</th></tr></thead><tbody>
      ${ms.map((m) => `<tr><td>${esc(m.name)}</td><td>${esc(m.active_ingredient)}</td><td>${esc(m.strength)}</td><td>${m.expiry_date ? esc(fmtDate(m.expiry_date)) : ""}</td><td>${esc(m.notes)}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">No medicines assigned to this child.</p>'));
  }
  if (sec.photos) {
    const own = (res, rows) => rows.flatMap((r) => attachmentsFor(res, r.id).filter((a) => a.mime.startsWith("image/")).map((a) => ({ a, date: r.date, label: r.vaccine || r.title || r.food || r.name || res })));
    const pics = [
      ...own("vaccines", state.data.vaccines.filter((v) => v.child_id === c.id && inR(v.date))),
      ...own("notes", state.data.notes.filter((e) => e.child_id === c.id && inR(e.date))),
      ...own("measurements", meas), ...own("foods", state.data.foods.filter((f) => f.child_id === c.id && inR(f.date))),
      ...own("documents", state.data.documents.filter((d) => d.child_id === c.id).map((d) => ({ ...d, date: d.issued_on || d.expiry_date || today, name: docLabel(d.doc_type) }))),
      ...own("fever_readings", state.data.fever_readings.filter((r) => r.child_id === c.id && inR(r.date))),
    ].sort((x, y) => x.date.localeCompare(y.date));
    parts.push(block("Photos", pics.length ? `<div class="r-photos">${pics.map((p) => `<figure><img src="/api/attachments/${p.a.id}/file" alt=""><figcaption>${esc(fmtDate(p.date))} · ${esc(p.label)}</figcaption></figure>`).join("")}</div>` : '<p class="muted">No photos in this period.</p>'));
  }
  parts.push(`<footer class="r-foot muted">Kids Health Log. Percentiles: WHO Child Growth Standards 2006 / WHO Growth Reference 2007 (LMS method). Personal record kept by the family; not a medical document.</footer>`);

  view.innerHTML = controls + `<article id="report" class="report">${parts.join("")}</article>`;
  const dlg = view.querySelector("#report-dialog");
  const form = view.querySelector("#report-form");
  const openChooser = (andPrint) => { state.reportPrintAfter = andPrint; dlg.showModal(); };
  const apply = () => {
    const picked = new Set([...form.querySelectorAll("input[name=sec]:checked")].map((x) => x.value));
    if (!picked.size) { view.querySelector("#r-error").textContent = "Select at least one section."; return false; }
    opt.childId = Number(form.elements.child.value);
    const kid = childById(opt.childId);
    opt.from = form.elements.from.value && form.elements.from.value > kid.birth_date ? form.elements.from.value : "";
    opt.to = form.elements.to.value || today;
    REPORT_SECTIONS.forEach(([k]) => { sec[k] = picked.has(k); });
    return true;
  };
  view.querySelector("#r-choose").onclick = () => openChooser(false);
  view.querySelector("#print").onclick = () => openChooser(true);
  view.querySelector("#r-cancel").onclick = () => dlg.close();
  view.querySelector("#r-all").onclick = () => form.querySelectorAll("input[name=sec]").forEach((x) => { x.checked = true; });
  view.querySelector("#r-none").onclick = () => form.querySelectorAll("input[name=sec]").forEach((x) => { x.checked = false; });
  form.elements.child.onchange = () => { const kid = childById(Number(form.elements.child.value)); form.elements.from.value = kid.birth_date; };
  view.querySelectorAll("[data-range]").forEach((b) => b.onclick = () => {
    const kid = childById(Number(form.elements.child.value));
    form.elements.to.value = today;
    const twelve = addMonths(today, -12);
    form.elements.from.value = b.dataset.range === "all" || twelve < kid.birth_date ? kid.birth_date : twelve;
  });
  view.querySelector("#r-preview").onclick = () => { if (apply()) { dlg.close(); render(); } };
  form.onsubmit = (ev) => {
    ev.preventDefault();
    if (!apply()) return;
    dlg.close();
    render();
    setTimeout(() => window.print(), 300);   // let the new content and images render first
  };
  if (state.reportAsk) { state.reportAsk = false; openChooser(true); }
}

// ---------------------------------------------------------------------------
// Treatments with a dose schedule (e.g. antibiotic every 8 h for 7 days)
// ---------------------------------------------------------------------------
function dt(dateStr, timeStr) { return new Date(`${dateStr}T${timeStr || "00:00"}`); }
function fmtDateTime(d) {
  return d.toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}
function fmtUntil(ms) {
  const m = Math.round(Math.abs(ms) / 60000), h = Math.floor(m / 60), r = m % 60;
  if (h >= 48) return `${Math.floor(h / 24)} days`;
  return h ? `${h} h ${r} min` : `${r} min`;
}
function treatmentState(t) {
  const doses = state.data.treatment_doses.filter((d) => d.treatment_id === t.id);
  const start = dt(t.start_date, t.start_time);
  const end = t.duration_days ? new Date(start.getTime() + t.duration_days * 86400000) : null;
  const last = doses.length ? doses[doses.length - 1] : null;
  const next = last ? new Date(dt(last.date, last.time).getTime() + t.interval_hours * 3600000) : start;
  const now = new Date();
  const expected = end ? Math.round((end - start) / (t.interval_hours * 3600000)) : null;
  const stopped = !!t.stopped_on;
  const finished = stopped || (end && next >= end) || (expected != null && doses.length >= expected);
  return { doses, start, end, next: finished ? null : next, last, expected, stopped, finished,
    dueIn: finished ? null : next - now };
}
async function giveDoseNow(t) {
  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  await api("POST", "/api/treatment_doses", { treatment_id: t.id, date: isoDate(now), time });
  await loadAll();
  render();
}

function renderTreatments(view) {
  const list = forVisible(state.data.treatments);
  const active = list.filter((t) => !treatmentState(t).finished);
  const done = list.filter((t) => treatmentState(t).finished);
  const card = (t) => {
    const st = treatmentState(t), c = childById(t.child_id);
    const due = st.dueIn != null ? (st.dueIn <= 0 ? `<span class="badge hot">due ${st.dueIn < -60000 ? fmtUntil(st.dueIn) + " ago" : "now"}</span>`
      : `<span class="badge">next in ${fmtUntil(st.dueIn)}</span>`) : `<span class="badge ok">${st.stopped ? "stopped" : "finished"}</span>`;
    return `<div class="card"><div class="row"><h3 style="margin:0"><span class="dot" style="background:${esc(childColor(c))}"></span>
        ${esc(c.name)} · ${esc(t.medicine)} ${t.dose ? esc(t.dose) : ""}</h3>${clipBadge("treatments", t.id)}<span class="spacer"></span>${due}</div>
      <p style="margin:6px 0">Every ${fmtNum(t.interval_hours, t.interval_hours % 1 ? 1 : 0)} h · from ${esc(fmtDateTime(st.start))}${st.end ? ` to ${esc(fmtDateTime(st.end))}` : " (no end date)"}
        ${t.reason ? ` · ${esc(t.reason)}` : ""}<br>
        <span class="muted">Doses given: ${st.doses.length}${st.expected != null ? ` of ${st.expected}` : ""}${st.next ? ` · next: ${esc(fmtDateTime(st.next))}` : ""}</span></p>
      <div class="row">${st.finished ? "" : `<button class="btn primary" data-give="${t.id}">✓ Given now</button>
        <button class="btn" data-give-at="${t.id}">Given at…</button><button class="btn" data-stop="${t.id}">Stop treatment</button>`}
        <button class="btn" data-edit-t="${t.id}">Edit</button></div>
      ${st.doses.length ? `<details style="margin-top:8px"><summary class="muted" style="cursor:pointer">Dose history (${st.doses.length})</summary>
        <table><tbody>${st.doses.slice().reverse().map((d) => `<tr class="click" data-dose="${d.id}"><td>${esc(fmtDate(d.date))}</td><td>${esc(d.time)}</td><td>${esc(d.note || "")}</td></tr>`).join("")}</tbody></table></details>` : ""}
      ${t.notes ? `<p class="muted" style="font-size:13px">${esc(t.notes)}</p>` : ""}</div>`;
  };
  view.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 style="margin:0">Treatments</h2><span class="spacer"></span>
      <button class="btn primary" id="add-t">+ Treatment</button></div>
    <p class="muted">For medicines with a schedule (for example an antibiotic every 8 hours for 7 days). The top bar reminds you of each dose and lets you mark it as given. Doses follow the time of the last dose given, not the clock.</p>
    <h3>Active (${active.length})</h3>${active.map(card).join("") || '<p class="empty">No active treatments.</p>'}
    <h3>Finished (${done.length})</h3>${done.map(card).join("") || '<p class="empty">None.</p>'}`;
  view.querySelector("#add-t").onclick = () => openForm("treatments", { start_date: isoDate(new Date()), start_time: nowTime() });
  const byId = (id) => state.data.treatments.find((t) => t.id === Number(id));
  view.querySelectorAll("[data-give]").forEach((b) => b.onclick = () => giveDoseNow(byId(b.dataset.give)));
  view.querySelectorAll("[data-give-at]").forEach((b) => b.onclick = () => openForm("treatment_doses", { treatment_id: Number(b.dataset.giveAt), date: isoDate(new Date()), time: nowTime() }));
  view.querySelectorAll("[data-stop]").forEach((b) => b.onclick = async () => {
    if (!confirm("Stop this treatment today?")) return;
    await api("PUT", `/api/treatments/${b.dataset.stop}`, { stopped_on: isoDate(new Date()) });
    await loadAll(); render();
  });
  view.querySelectorAll("[data-edit-t]").forEach((b) => b.onclick = () => editRow("treatments", Number(b.dataset.editT)));
  view.querySelectorAll("tr[data-dose]").forEach((tr) => tr.onclick = () => editRow("treatment_doses", Number(tr.dataset.dose)));
}

// ---------------------------------------------------------------------------
// Foods introduced and reactions, with the 14 EU allergens
// ---------------------------------------------------------------------------
const ALLERGENS = [
  ["gluten", "Cereals with gluten"], ["crustaceans", "Crustaceans"], ["eggs", "Eggs"], ["fish", "Fish"],
  ["peanuts", "Peanuts"], ["soybeans", "Soya"], ["milk", "Milk"], ["nuts", "Tree nuts"], ["celery", "Celery"],
  ["mustard", "Mustard"], ["sesame", "Sesame"], ["sulphites", "Sulphites"], ["lupin", "Lupin"], ["molluscs", "Molluscs"],
];
const REACTION_LABEL = { none: "no reaction", mild: "mild", moderate: "moderate", severe: "severe" };

function renderFoods(view) {
  view.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 style="margin:0">Foods and reactions</h2><span class="spacer"></span>
      <button class="btn primary" id="add-food">+ Food</button></div>` +
    visibleChildren().map((c) => {
      const rows = state.data.foods.filter((f) => f.child_id === c.id);
      const grid = ALLERGENS.map(([k, l]) => {
        const tries = rows.filter((f) => f.allergen === k);
        const worst = tries.reduce((w, f) => Math.max(w, ["none", "mild", "moderate", "severe"].indexOf(f.reaction)), -1);
        const cls = !tries.length ? "" : worst >= 1 ? "react" : "ok";
        return `<div class="allergen ${cls}"><b>${esc(l)}</b><br><span class="muted" style="font-size:12px">${tries.length ?
          `${worst >= 1 ? "⚠ " + REACTION_LABEL[["none", "mild", "moderate", "severe"][worst]] : "✓"} · first ${esc(fmtDate(tries[0].date))}` : "not yet"}</span></div>`;
      }).join("");
      return `<div class="card"><h3 style="margin-top:0"><span class="dot" style="background:${esc(childColor(c))}"></span> ${esc(c.name)}</h3>
        <div class="allergen-grid">${grid}</div>
        <p class="muted" style="font-size:12px">The 14 allergens that EU food labels must highlight (Regulation (EU) No 1169/2011, Annex II). Mark the allergen when you record a food that contains it.</p>
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Age</th><th>Food</th><th>Allergen</th><th>Reaction</th><th>Notes</th></tr></thead><tbody>
        ${rows.slice().reverse().map((f) => `<tr class="click" data-id="${f.id}"><td>${esc(fmtDate(f.date))}</td><td>${esc(ageLabel(c, f.date))}</td>
          <td>${esc(f.food)}${clipBadge("foods", f.id)}</td><td>${f.allergen ? esc((ALLERGENS.find((a) => a[0] === f.allergen) || ["", f.allergen])[1]) : ""}</td>
          <td><span class="badge ${f.reaction === "none" ? "" : f.reaction === "mild" ? "warn" : "hot"}">${esc(REACTION_LABEL[f.reaction])}</span>${f.reaction_notes ? `<br><span class="muted" style="font-size:12px">${esc(f.reaction_notes)}</span>` : ""}</td>
          <td>${esc(f.notes)}</td></tr>`).join("") || '<tr><td colspan="6" class="empty">Nothing recorded yet.</td></tr>'}
        </tbody></table></div></div>`;
    }).join("");
  view.querySelector("#add-food").onclick = () => openForm("foods", { date: isoDate(new Date()), reaction: "none" });
  view.querySelectorAll("tr.click").forEach((tr) => tr.onclick = () => editRow("foods", Number(tr.dataset.id)));
}

// ---------------------------------------------------------------------------
// Documents with expiry (passport, ID, visa, health cards...)
// ---------------------------------------------------------------------------
const DOCUMENT_TYPES = [["passport", "Passport"], ["id_card", "ID card (DNI)"], ["visa", "Visa"],
  ["health_card", "Health card (SIP)"], ["ehic", "European Health Insurance Card"], ["insurance", "Insurance"],
  ["birth_certificate", "Birth certificate / family book"], ["other", "Other"]];
function docLabel(t) { return (DOCUMENT_TYPES.find((d) => d[0] === t) || [t, t])[1]; }
function docOwner(d) { const c = d.child_id ? childById(d.child_id) : null; return c ? c.name : (d.holder || "family"); }
function docStatus(d) {
  if (!d.expiry_date) return { level: 0, text: "no expiry" };
  const left = daysBetween(isoDate(new Date()), d.expiry_date);
  if (left < 0) return { level: 2, text: "expired" };
  if (left <= setting("alerts.document_expiry_warning_days", 180)) return { level: 1, text: `expires in ${left} d` };
  return { level: 0, text: "valid" };
}
function renderDocuments(view) {
  const docs = state.data.documents.filter((d) => d.child_id == null || state.childId == null || d.child_id === state.childId);
  view.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 style="margin:0">Documents</h2><span class="spacer"></span>
      <button class="btn primary" id="add-doc">+ Document</button></div>
    <p class="muted">Passports, ID cards, visas, health cards... with expiry date and a photo. The top bar warns ${setting("alerts.document_expiry_alert_days", 90)} days before a document expires. Before a trip, check the entry rules of the destination (for example the passport validity required for a visa) on the official consulate or Foreign Affairs website.</p>
    <div class="card table-wrap"><table><thead><tr><th>Document</th><th>For</th><th>Number</th><th>Issued</th><th>Expires</th><th>Status</th><th>Notes</th></tr></thead><tbody>
    ${docs.map((d) => { const st = docStatus(d); return `<tr class="click" data-id="${d.id}"><td><b>${esc(docLabel(d.doc_type))}</b>${clipBadge("documents", d.id)}</td>
      <td>${esc(docOwner(d))}</td><td>${esc(d.number)}</td><td>${d.issued_on ? esc(fmtDate(d.issued_on)) : ""}</td><td>${d.expiry_date ? esc(fmtDate(d.expiry_date)) : ""}</td>
      <td><span class="badge ${st.level === 2 ? "hot" : st.level === 1 ? "warn" : "ok"}">${esc(st.text)}</span></td><td>${esc(d.notes)}</td></tr>`; }).join("") ||
      '<tr><td colspan="7" class="empty">No documents yet.</td></tr>'}
    </tbody></table></div>`;
  view.querySelector("#add-doc").onclick = () => openForm("documents", { doc_type: "passport" });
  view.querySelectorAll("tr.click").forEach((tr) => tr.onclick = () => editRow("documents", Number(tr.dataset.id)));
}

// ---------------------------------------------------------------------------
// Leaflets: dose summary and official leaflet for every medicine used or kept at home
// ---------------------------------------------------------------------------
// "Apiretal 100 mg/ml" and "apiretal" are the same medicine here: grouped by the first word, without accents.
function medKey(name) {
  return String(name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().split(/[\s,(/]+/)[0];
}

function leafletGroups() {
  const groups = new Map();
  const group = (name) => {
    const key = medKey(name);
    if (!key) return null;
    if (!groups.has(key)) groups.set(key, { key, names: new Set(), fevers: 0, treatments: 0, lastUsed: "", kits: new Map(), leaflets: [] });
    const g = groups.get(key);
    g.names.add(name.trim());
    return g;
  };
  for (const r of state.data.fever_readings) {
    const g = r.medication && group(r.medication);
    if (g) { g.fevers++; if (r.date > g.lastUsed) g.lastUsed = r.date; }
  }
  for (const t of state.data.treatments) {
    const g = group(t.medicine);
    if (g) { g.treatments++; if (t.start_date > g.lastUsed) g.lastUsed = t.start_date; }
  }
  for (const m of state.data.medicines.filter((x) => x.category !== "supply")) {
    const g = group(m.name);
    if (g) g.kits.set(m.kit_id, kitName(m.kit_id));
  }
  for (const l of state.data.leaflets) {
    const g = group(l.name);
    if (g) g.leaflets.push(l);
  }
  return [...groups.values()].sort((a, b) => (b.leaflets.length ? 0 : 1) - (a.leaflets.length ? 0 : 1) ||
    (b.lastUsed || "").localeCompare(a.lastUsed || "") || a.key.localeCompare(b.key));
}

function renderLeaflets(view) {
  const groups = leafletGroups();
  const online = !!setting("leaflets.cima_lookup", true);
  const cima = state.cima || (state.cima = {});
  const missing = groups.filter((g) => !g.leaflets.length).length;
  const shortest = (g) => [...g.names].sort((a, b) => a.length - b.length)[0];

  const attachmentsHtml = (l) => attachmentsFor("leaflets", l.id).map((a) => a.mime === "application/pdf"
    ? `<a class="btn" href="/api/attachments/${a.id}/file" target="_blank">📄 ${esc(a.filename)}</a>`
    : `<a href="/api/attachments/${a.id}/file" target="_blank"><img class="leaflet-img" src="/api/attachments/${a.id}/file" alt="${esc(a.filename)}"></a>`).join("");

  const cimaBox = (g) => {
    const c = cima[g.key];
    if (!c) return "";
    if (c.loading) return `<p class="muted">Searching CIMA for “${esc(c.query)}”...</p>`;
    const err = c.error ? `<p class="error">${esc(c.error)}</p>` : "";
    if (!c.results) return err;
    if (!c.results.length) return `<p class="muted">CIMA found nothing for “${esc(c.query)}”. Try the active ingredient (e.g. paracetamol) or attach a photo of the leaflet.</p>`;
    return err + `<div class="table-wrap"><table><thead><tr><th>CIMA: ${c.total} result(s) for “${esc(c.query)}”</th><th>Holder</th><th></th></tr></thead><tbody>
      ${c.results.map((r, i) => `<tr><td>${esc(r.name)} ${r.marketed ? "" : '<span class="badge">not marketed</span>'}</td><td class="muted">${esc(r.holder)}</td>
        <td style="white-space:nowrap">${r.leaflet_html ? `<a class="btn" href="${esc(r.leaflet_html)}" target="_blank" rel="noopener noreferrer">View</a>` : ""}
        ${r.leaflet_pdf ? `<button class="btn primary" data-cima-save="${esc(g.key)}" data-i="${i}">Save leaflet</button>` : '<span class="muted">no leaflet</span>'}</td></tr>`).join("")}
      </tbody></table></div>`;
  };

  const card = (g) => {
    const uses = [g.fevers ? `${g.fevers}× in fevers` : "", g.treatments ? `${g.treatments} treatment(s)` : ""].filter(Boolean).join(", ");
    const facts = [uses && `Used: ${uses}${g.lastUsed ? `, last ${fmtDate(g.lastUsed)}` : ""}`].filter(Boolean);
    const kitLinks = [...g.kits].map(([id, name]) => `<button class="link-btn" data-go-kit="${id}" title="Open this kit">${esc(name)}</button>`).join(", ");
    const body = g.leaflets.map((l) => `<div class="leaflet">
        <div class="row"><b>${esc(l.name)}</b>${l.active_ingredient ? `<span class="muted">${esc(l.active_ingredient)}</span>` : ""}<span class="spacer"></span>
          ${l.source_url ? `<a class="btn" href="${esc(l.source_url)}" target="_blank" rel="noopener noreferrer">Official page</a>` : ""}
          <button class="btn" data-edit-leaflet="${l.id}">Edit</button></div>
        ${l.dosing ? `<div class="dosing">${esc(l.dosing)}</div>` : `<p class="muted" style="font-size:13px">No dose summary yet: open the leaflet and copy its dosing table into “Doses at a glance”.</p>`}
        ${l.notes ? `<p style="font-size:13px">${esc(l.notes)}</p>` : ""}
        <div class="row" style="gap:8px;flex-wrap:wrap">${attachmentsHtml(l) || '<span class="muted" style="font-size:13px">No leaflet file yet.</span>'}</div>
      </div>`).join("");
    return `<div class="card drop-zone" data-drop="${esc(g.key)}">
      <div class="row"><h3 style="margin:0">${[...g.names].map((n) => `${esc(n)} <button class="link-btn" title="Fix this name everywhere" data-rename="${esc(n)}">✎ Rename</button>`).join(" · ")}</h3><span class="spacer"></span>
        ${g.leaflets.length ? '<span class="badge ok">leaflet saved</span>' : '<span class="badge warn">no leaflet</span>'}</div>
      ${facts.length || g.kits.size ? `<p class="muted" style="font-size:13px;margin:4px 0">${esc(facts.join(" · "))}${facts.length && g.kits.size ? " · " : ""}${g.kits.size ? `In kit: ${kitLinks}` : "Not in any kit"}</p>` : ""}
      ${body}
      <div class="row" style="margin-top:8px">
        ${online ? `<button class="btn" data-cima="${esc(g.key)}" data-q="${esc(shortest(g))}">🔎 Find in CIMA</button>` : ""}
        <button class="btn" data-add-leaflet="${esc(shortest(g))}">${g.leaflets.length ? "+ Another leaflet" : "+ Add leaflet (photo, PDF or notes)"}</button>
        <button class="btn" data-add-to-kit="${esc(g.key)}">💊 Add to a kit</button></div>
      ${cimaBox(g)}
    </div>`;
  };

  view.innerHTML = `<div class="row" style="margin-bottom:12px"><h2 style="margin:0">Leaflets</h2><span class="spacer"></span>
      <button class="btn primary" id="add-leaflet">+ Leaflet</button></div>
    <p class="muted">Every medicine you have used in fevers or treatments, or keep in a kit, with its dose table and the official leaflet,
      in case the paper one gets lost. Drop a photo or PDF of a leaflet on a card to attach it. ${missing ? `<b>${missing}</b> without a leaflet yet.` : ""}
      ${online ? "“Find in CIMA” looks the medicine up on cima.aemps.es (Spanish medicines agency) and saves the official leaflet PDF here; it is the only button that goes online." :
        `CIMA lookup is off (config/settings.json). You can still open <a href="https://cima.aemps.es/cima/publico/home.html" target="_blank" rel="noopener noreferrer">CIMA</a>, download the leaflet and attach it.`}</p>
    <p class="muted" style="font-size:13px">Children's doses usually depend on weight. When the paediatrician gave you a different dose, that one counts: write it in the notes.</p>
    ${groups.map(card).join("") || '<div class="card empty">No medicines yet. They appear here when you log a fever with a medicine, a treatment or a kit item, or add a leaflet.</div>'}`;

  view.querySelector("#add-leaflet").onclick = () => openForm("leaflets");
  view.querySelectorAll("[data-go-kit]").forEach((b) => b.onclick = () => { state.medKit = Number(b.dataset.goKit); goTo("medicines"); });
  view.querySelectorAll("[data-add-to-kit]").forEach((b) => b.onclick = () => {
    const g = groups.find((x) => x.key === b.dataset.addToKit);
    const l = g.leaflets[0];
    openForm("medicines", { category: "medicine", name: l ? l.name : shortest(g), active_ingredient: l?.active_ingredient || "",
      kit_id: state.medKit ?? state.data.kits[0]?.id, notes: l?.nregistro ? `CIMA registration ${l.nregistro}` : "" });
  });
  if (state.leafletFocus) {              // arrived from the leaf icon in Kits
    const target = view.querySelector(`[data-drop="${CSS.escape(state.leafletFocus)}"]`);
    state.leafletFocus = null;
    if (target) {
      target.classList.add("focus");
      target.scrollIntoView({ block: "center" });
      setTimeout(() => target.classList.remove("focus"), 2500);
    }
  }
  view.querySelectorAll("[data-rename]").forEach((b) => b.onclick = async () => {
    const from = b.dataset.rename;
    const to = (prompt(`Correct name for “${from}”.\nIt changes in every fever reading, treatment, kit item and leaflet that uses it.`, from) || "").trim();
    if (!to || to === from) return;
    try {
      const res = await api("POST", "/api/rename_medicine", { from, to });
      const u = res.updated;
      alertBox(`“${from}” → “${to}”: ${u.fever_readings} fever reading(s), ${u.treatments} treatment(s), ${u.medicines} kit item(s), ${u.leaflets} leaflet(s).`);
      await loadAll();
      render();
    } catch (err) {
      alertBox(err.message, true);
    }
  });
  view.querySelectorAll("[data-drop]").forEach((cardEl) => enableDrop(cardEl, async (files) => {
    const g = groups.find((x) => x.key === cardEl.dataset.drop);
    try {
      const leaflet = g.leaflets[0] || await api("POST", "/api/leaflets", { name: shortest(g) });
      for (const f of files) await uploadAttachment("leaflets", leaflet.id, await prepareFile(f));
      await loadAll();
      render();
    } catch (err) {
      alertBox(err.message, true);
    }
  }));
  view.querySelectorAll("[data-add-leaflet]").forEach((b) => b.onclick = () => openForm("leaflets", { name: b.dataset.addLeaflet }));
  view.querySelectorAll("[data-edit-leaflet]").forEach((b) => b.onclick = () => editRow("leaflets", Number(b.dataset.editLeaflet)));
  view.querySelectorAll("[data-cima]").forEach((b) => b.onclick = async () => {
    const key = b.dataset.cima, query = b.dataset.q;
    cima[key] = { loading: true, query };
    render();
    try {
      const res = await api("GET", `/api/cima/search?name=${encodeURIComponent(query)}`);
      cima[key] = { ...res, query };
    } catch (err) {
      cima[key] = { error: err.message, query };
    }
    if (state.view === "leaflets") render();
  });
  view.querySelectorAll("[data-cima-save]").forEach((b) => b.onclick = async () => {
    const key = b.dataset.cimaSave, hit = cima[key].results[Number(b.dataset.i)];
    const g = groups.find((x) => x.key === key);
    b.disabled = true;
    b.textContent = "Downloading...";
    try {
      let leaflet = g.leaflets.find((l) => !l.nregistro || l.nregistro === hit.nregistro);
      if (!leaflet) leaflet = await api("POST", "/api/leaflets", { name: hit.name, nregistro: hit.nregistro, source_url: hit.leaflet_html || "" });
      await api("POST", `/api/leaflets/${leaflet.id}/cima`, { nregistro: hit.nregistro });
      delete cima[key];
      await loadAll();
      render();
    } catch (err) {
      cima[key] = { ...cima[key], error: err.message };
      render();
    }
  });
}

// ---------------------------------------------------------------------------
// Generic form dialog (with attachments: file picker, phone camera or pasted screenshot)
// ---------------------------------------------------------------------------
const EVENT_CATEGORIES = [
  ["doctor_visit", "Doctor visit"], ["checkup", "Check-up"], ["emergency", "Emergency / A&E"],
  ["illness", "Illness"], ["fever", "Fever episode"], ["stomach", "Tummy / vomiting / diarrhoea"],
  ["respiratory", "Cough / cold / breathing"], ["rash", "Rash / skin"], ["injury", "Injury / fall"],
  ["tooth", "Tooth"], ["dental", "Dentist"], ["vision", "Eyes / vision"], ["hearing", "Hearing"],
  ["absence", "Nursery / school absence"], ["allergy", "Allergy / reaction"], ["milestone", "Milestone"],
  ["medication", "Medication"], ["other", "Other"],
];
const MEDICINE_FORMS = [["syrup", "Syrup"], ["drops", "Drops"], ["tablet", "Tablet"], ["sachet", "Sachet"],
  ["suppository", "Suppository"], ["cream", "Cream"], ["spray", "Spray"], ["inhaler", "Inhaler"],
  ["solution", "Solution"], ["device", "Device / material"], ["other", "Other"]];

const FORMS = {
  children: { title: "Child", fields: [
    ["name", "Name", "text", { required: true }],
    ["sex", "Sex (selects the WHO boys/girls curves)", "select", { options: [["male", "Boy"], ["female", "Girl"]], required: true }],
    ["birth_date", "Birth date", "date", { required: true }],
    ["color", "Colour", "color"],
    ["blood_type", "Blood type", "text"],
    ["allergies", "Allergies", "text"],
    ["health_card", "Health card number (SIP / tarjeta sanitaria)", "text"],
    ["paediatrician", "Paediatrician (name, phone)", "text"],
    ["health_centre", "Health centre (name, phone)", "text"],
    ["notes", "Notes", "textarea"],
  ] },
  measurements: { title: "Weight / height", fields: [
    ["child_id", "Child", "child"], ["date", "Date", "date", { required: true }],
    ["weight_kg", "Weight (kg)", "number", { step: "0.001", min: "0" }],
    ["height_cm", "Length / height (cm)", "number", { step: "0.1", min: "0" }],
    ["head_cm", "Head circumference (cm)", "number", { step: "0.1", min: "0" }],
    ["notes", "Notes", "textarea"],
  ] },
  fever_readings: { title: "Fever reading", fields: [
    ["child_id", "Child", "child"], ["date", "Date", "date", { required: true }],
    ["time", "Time", "time", { required: true }],
    ["temperature_c", "Temperature (°C)", "number", { step: "0.1", min: "30", max: "45" }],
    ["medication", "Medication", "text", { list: "med-list" }],
    ["dose", "Amount (e.g. 5 ml, 120 mg)", "text"],
    ["notes", "Other (symptoms, how they are, etc.)", "textarea"],
  ] },
  vaccines: { title: "Vaccine", fields: [
    ["child_id", "Child", "child"], ["date", "Date", "date", { required: true }],
    ["vaccine", "Vaccine", "text", { required: true, list: "vaccine-list" }],
    ["dose", "Dose (e.g. 1 of 3, booster)", "text"],
    ["status", "Status", "select", { options: [["given", "Given"], ["scheduled", "Scheduled"]], required: true }],
    ["lot", "Lot number", "text"], ["place", "Health centre", "text"], ["notes", "Notes / reactions", "textarea"],
  ] },
  notes: { title: "Event", fields: [
    ["child_id", "Child", "child"],
    ["category", "Type", "select", { required: true, options: EVENT_CATEGORIES }],
    ["title", "Title (e.g. first tooth, paediatrician visit)", "text", { required: true }],
    ["date", "Date", "date", { required: true }], ["time", "Time (optional)", "time"],
    ["end_date", "Until (optional, for things lasting several days)", "date"],
    ["text", "Details", "textarea"],
    ["_remind", "Remind me to repeat it (e.g. next dentist check)", "remind_again"],
  ] },
  kits: { title: "Kit", fields: [
    ["name", "Name (e.g. Home, Car, Grandparents)", "text", { required: true }],
    ["notes", "Notes (where it is, who checks it...)", "textarea"],
  ] },
  medicines: { title: "Kit item", fields: [
    ["category", "Type", "select", { required: true, options: [["medicine", "Medicine"], ["supply", "Supply or device (thermometer, plasters, gauze...)"]] }],
    ["kit_id", "Kit", "kitsel"],
    ["name", "Name (as on the box)", "text", { required: true }],
    ["active_ingredient", "Active ingredient (e.g. paracetamol)", "text", { list: "ingredient-list", medOnly: true }],
    ["form", "Form", "select", { options: [["", "-"], ...MEDICINE_FORMS.filter(([v]) => v !== "device")], medOnly: true }],
    ["strength", "Strength (e.g. 100 mg/ml)", "text", { medOnly: true }],
    ["quantity", "Quantity", "number", { step: "0.1", min: "0" }],
    ["unit", "Unit (bottles, ml, tablets...)", "text"],
    ["expiry_date", "Expiry date", "date"],
    ["opened_date", "Opened on", "date"],
    ["use_within_days", "Use within N days after opening (see leaflet)", "number", { step: "1", min: "0", medOnly: true }],
    ["location", "Where in the kit (shelf, bag...)", "text", { list: "location-list" }],
    ["child_id", "For", "child_optional", { medOnly: true }],
    ["kit_item", "Home kit item", "kit"],
    ["notes", "Notes (dose by weight from paediatrician, etc.)", "textarea"],
  ] },
  treatments: { title: "Treatment", fields: [
    ["child_id", "Child", "child"],
    ["medicine", "Medicine", "text", { required: true, list: "med-list" }],
    ["dose", "Dose each time (e.g. 5 ml)", "text"],
    ["interval_hours", "Every N hours", "number", { required: true, step: "0.5", min: "0.25", max: "168" }],
    ["start_date", "First dose date", "date", { required: true }], ["start_time", "First dose time", "time", { required: true }],
    ["duration_days", "For N days (empty = until you stop it)", "number", { step: "0.5", min: "0" }],
    ["reason", "Reason (e.g. otitis)", "text"], ["stopped_on", "Stopped on", "date"], ["notes", "Notes (prescribed by, fridge...)", "textarea"],
  ] },
  treatment_doses: { title: "Dose given", fields: [
    ["treatment_id", "Treatment", "treatment"], ["date", "Date", "date", { required: true }], ["time", "Time", "time", { required: true }],
    ["note", "Note (e.g. spat some out)", "text"],
  ] },
  foods: { title: "Food", fields: [
    ["child_id", "Child", "child"], ["date", "Date", "date", { required: true }],
    ["food", "Food", "text", { required: true, list: "food-list" }],
    ["allergen", "Contains allergen (EU list of 14)", "select", { options: [["", "-"], ...ALLERGENS] }],
    ["reaction", "Reaction", "select", { required: true, options: [["none", "No reaction"], ["mild", "Mild"], ["moderate", "Moderate"], ["severe", "Severe"]] }],
    ["reaction_notes", "Reaction details (what, how long after)", "textarea"], ["notes", "Notes", "text"],
  ] },
  documents: { title: "Document", fields: [
    ["doc_type", "Type", "select", { required: true, options: DOCUMENT_TYPES }],
    ["child_id", "For", "child_optional"], ["holder", "Holder (if not a child)", "text"],
    ["number", "Number", "text"], ["issued_on", "Issued on", "date"], ["expiry_date", "Expiry date", "date"],
    ["issuer", "Issued by", "text"], ["notes", "Notes", "textarea"],
  ] },
  leaflets: { title: "Leaflet", fields: [
    ["name", "Medicine (as on the box, e.g. Apiretal 100 mg/ml)", "text", { required: true, list: "med-list" }],
    ["active_ingredient", "Active ingredient (e.g. paracetamol)", "text", { list: "ingredient-list" }],
    ["dosing", "Doses at a glance (copy the leaflet's table: weight/age -> dose, interval, maximum per day)", "textarea"],
    ["notes", "Notes (paediatrician's own dose, what it is for...)", "textarea"],
    ["nregistro", "CIMA registration number (filled in when downloaded from CIMA)", "text"],
    ["source_url", "Link to the official leaflet", "url"],
  ] },
  reminders: { title: "Reminder", fields: [
    ["title", "What", "text", { required: true }],
    ["child_id", "For", "child_optional"],
    ["show_from", "Show from (appears at the top from this day; today = now)", "date", { required: true }],
    ["show_time", "From this time (optional)", "time"],
    ["due_date", "Due date (optional)", "date"],
    ["repeat", "Repeat", "select", { required: true, options: [["none", "No"], ["weekly", "Every week"], ["monthly", "Every month"], ["yearly", "Every year"]] }],
    ["text", "Details", "textarea"],
  ] },
};
const ATTACHABLE = new Set(["measurements", "fever_readings", "vaccines", "notes", "medicines", "reminders", "treatments", "foods", "documents", "leaflets"]);
// Fields that hold a date the child must already have been born on (also checked by the server).
const BIRTH_BOUND_FIELDS = { measurements: ["date"], fever_readings: ["date"], vaccines: ["date"], notes: ["date", "end_date"], foods: ["date"], treatments: ["start_date"], treatment_doses: ["date"] };

function datalist(id, values) {
  const uniq = [...new Set(values.filter(Boolean).map((v) => v.trim()))].sort();
  return `<datalist id="${id}">${uniq.map((v) => `<option value="${esc(v)}">`).join("")}</datalist>`;
}

function attachmentsFor(resource, rowId) {
  return state.data.attachments.filter((a) => a.resource === resource && a.row_id === rowId);
}
function clipBadge(resource, rowId) {
  const n = attachmentsFor(resource, rowId).length;
  return n ? ` <span class="badge" title="${n} attachment(s)">📎${n}</span>` : "";
}

// Downscale large photos so a phone picture does not take 10 MB; screenshots stay as they are.
// ---------------------------------------------------------------------------
// Photo / PDF viewer: attachments open in a pop-up over the page, not in a new tab.
// Left/right arrows go through the other files next to the one clicked; Esc closes.
// ---------------------------------------------------------------------------
const ATTACHMENT_LINK = 'a[href^="/api/attachments/"], a[href^="blob:"]';

function viewerDialog() {
  let dlg = document.getElementById("viewer");
  if (dlg) return dlg;
  dlg = document.createElement("dialog");
  dlg.id = "viewer";
  dlg.innerHTML = `<div class="viewer-bar"><span id="viewer-name"></span><span class="spacer"></span>
      <button type="button" class="btn" id="viewer-prev" title="Previous (←)">‹</button>
      <button type="button" class="btn" id="viewer-next" title="Next (→)">›</button>
      <a class="btn" id="viewer-tab" target="_blank" rel="noopener">Open in new tab</a>
      <button type="button" class="btn" id="viewer-close" title="Close (Esc)">✕</button></div>
    <div id="viewer-body"></div>`;
  document.body.appendChild(dlg);
  dlg.querySelector("#viewer-close").onclick = () => dlg.close();
  dlg.addEventListener("click", (ev) => { if (ev.target === dlg) dlg.close(); });   // click outside the picture
  dlg.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowLeft") { ev.preventDefault(); dlg.querySelector("#viewer-prev").click(); }
    if (ev.key === "ArrowRight") { ev.preventDefault(); dlg.querySelector("#viewer-next").click(); }
  });
  return dlg;
}

function openViewer(links, index) {
  const dlg = viewerDialog();
  const show = (i) => {
    const a = links[i];
    const isImage = !!a.querySelector("img");
    const name = a.querySelector("img")?.alt || a.textContent.replace("📄", "").replace(/^PDF/, "").trim() || "file";
    dlg.querySelector("#viewer-name").textContent = links.length > 1 ? `${name} (${i + 1}/${links.length})` : name;
    dlg.querySelector("#viewer-body").innerHTML = isImage
      ? `<img src="${esc(a.href)}" alt="${esc(name)}">`
      : `<iframe src="${esc(a.href)}" title="${esc(name)}"></iframe>`;
    dlg.querySelector("#viewer-tab").href = a.href;
    dlg.querySelector("#viewer-prev").style.display = links.length > 1 ? "" : "none";
    dlg.querySelector("#viewer-next").style.display = links.length > 1 ? "" : "none";
    dlg.querySelector("#viewer-prev").onclick = () => show((i - 1 + links.length) % links.length);
    dlg.querySelector("#viewer-next").onclick = () => show((i + 1) % links.length);
  };
  show(index);
  if (!dlg.open) dlg.showModal();
}

document.addEventListener("click", (ev) => {
  const link = ev.target.closest(ATTACHMENT_LINK);
  if (!link || link.id === "viewer-tab" || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;   // Ctrl+click still opens a tab
  ev.preventDefault();
  const group = link.closest(".thumbs, .leaflet, .day-item, .card, dialog") || document.body;
  const links = [...group.querySelectorAll(ATTACHMENT_LINK)].filter((a) => a.id !== "viewer-tab");
  openViewer(links, Math.max(0, links.indexOf(link)));
});

// Drag and drop of images and PDFs onto an element. onFiles = null switches it off.
function enableDrop(el, onFiles) {
  const accepts = (ev) => onFiles && [...(ev.dataTransfer?.types || [])].includes("Files");
  el.ondragover = (ev) => { if (!accepts(ev)) return; ev.preventDefault(); ev.dataTransfer.dropEffect = "copy"; el.classList.add("drag-over"); };
  el.ondragleave = (ev) => { if (!el.contains(ev.relatedTarget)) el.classList.remove("drag-over"); };
  el.ondrop = (ev) => {
    el.classList.remove("drag-over");
    if (!accepts(ev)) return;
    ev.preventDefault();
    const files = [...ev.dataTransfer.files].filter((f) => f.type.startsWith("image/") || f.type === "application/pdf");
    if (files.length) onFiles(files);
    else alertBox("Only images and PDF files can be attached.", true);
  };
}

// Short message at the top of the page (no browser pop-up).
function alertBox(text, isError = false) {
  let box = document.getElementById("flash");
  if (!box) {
    box = document.createElement("div");
    box.id = "flash";
    document.body.appendChild(box);
  }
  box.textContent = text;
  box.className = isError ? "error" : "";
  box.style.display = "block";
  clearTimeout(alertBox.timer);
  alertBox.timer = setTimeout(() => { box.style.display = "none"; }, 6000);
}

async function prepareFile(file) {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return { blob: file, name: file.name || "file" };
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { return { blob: file, name: file.name || "image" }; }
  const side = Math.max(bitmap.width, bitmap.height);
  if (side <= setting("max_photo_side_px", 2000) && file.size < 4 * 1024 * 1024) return { blob: file, name: file.name || "image.png" };
  const scale = Math.min(1, setting("max_photo_side_px", 2000) / side);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.85));
  const base = (file.name || "photo").replace(/\.[^.]+$/, "");
  return { blob, name: `${base}.jpg` };
}

async function uploadAttachment(resource, rowId, item) {
  const res = await fetch(`/api/attachments?resource=${resource}&row_id=${rowId}`, {
    method: "POST",
    headers: { "Content-Type": item.blob.type || "application/octet-stream", "X-Filename": encodeURIComponent(item.name) },
    body: item.blob,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload.error || `HTTP ${res.status}`);
  return payload;
}

function openForm(resource, values = {}, rowId = null) {
  const spec = FORMS[resource];
  const dlg = document.getElementById("dialog");
  const defaults = { ...values };
  if (resource === "reminders" && !defaults.show_from) defaults.show_from = isoDate(new Date());
  if (resource === "reminders" && !defaults.repeat) defaults.repeat = "none";
  if (resource === "medicines" && !defaults.category) defaults.category = "medicine";
  if (resource === "medicines" && defaults.kit_id == null) defaults.kit_id = state.medKit ?? state.data.kits[0]?.id;
  if (!["children", "medicines", "reminders", "documents", "treatment_doses", "kits", "leaflets"].includes(resource) && defaults.child_id == null) {
    defaults.child_id = state.childId ?? state.data.children[0]?.id;
  }
  if (resource === "vaccines" && !defaults.status) defaults.status = defaults.date > isoDate(new Date()) ? "scheduled" : "given";
  if (resource === "children" && !defaults.color) defaults.color = palette()[state.data.children.length % palette().length];
  if (resource === "notes" && !defaults.category) defaults.category = "doctor_visit";
  document.getElementById("dialog-title").textContent = (rowId ? "Edit " : "New ") + spec.title.toLowerCase();
  const kitItems = state.ref ? state.ref.home_kit.items : [];
  const html = spec.fields.map(([name, label, type, opts = {}]) => {
    const v = defaults[name] ?? "";
    const req = opts.required ? "required" : "";
    let input;
    if (type === "child" || type === "child_optional") {
      const none = type === "child_optional" ? `<option value="">Whole family</option>` : "";
      input = `<select name="${name}" ${type === "child" ? "required" : ""}>${none}${state.data.children.map((c) =>
        `<option value="${c.id}" ${v !== "" && c.id === Number(v) ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>`;
    } else if (type === "kitsel") {
      input = `<select name="${name}" required>${state.data.kits.map((k) =>
        `<option value="${k.id}" ${k.id === Number(v) ? "selected" : ""}>${esc(k.name)}</option>`).join("")}</select>`;
    } else if (type === "time") {
      input = `<input type="time" name="${name}" value="${esc(v)}" ${req} class="time-input">`;
    } else if (type === "remind_again") {
      input = `<select name="${name}"><option value="">No</option><option value="6">In 6 months</option><option value="12">In 12 months</option></select>`;
    } else if (type === "treatment") {
      input = `<select name="${name}" required>${state.data.treatments.map((t) =>
        `<option value="${t.id}" ${t.id === Number(v) ? "selected" : ""}>${esc(childById(t.child_id)?.name || "")} · ${esc(t.medicine)}</option>`).join("")}</select>`;
    } else if (type === "kit") {
      input = `<select name="${name}"><option value="">-</option>${kitItems.map((k) =>
        `<option value="${esc(k.key)}" ${k.key === v ? "selected" : ""}>${esc(k.name)}</option>`).join("")}</select>`;
    } else if (type === "select") {
      input = `<select name="${name}" ${req}>${opts.options.map(([val, lbl]) =>
        `<option value="${val}" ${val === v ? "selected" : ""}>${esc(lbl)}</option>`).join("")}</select>`;
    } else if (type === "textarea") {
      input = `<textarea name="${name}">${esc(v)}</textarea>`;
    } else {
      const extra = ["step", "min", "max", "list"].filter((k) => opts[k]).map((k) => `${k}="${opts[k]}"`).join(" ");
      input = `<input type="${type}" name="${name}" value="${esc(v)}" ${req} ${extra}>`;
    }
    return `<div class="field${opts.medOnly ? " med-only" : ""}"><label>${esc(label)}</label>${input}</div>`;
  }).join("");
  const attachBox = ATTACHABLE.has(resource) ? `<div class="field"><label>Photos and documents</label>
      <div class="thumbs" id="thumbs"></div>
      <div class="row"><label class="btn">📷 Photo or file<input type="file" id="att-input" accept="image/*,application/pdf" multiple hidden></label>
      <span class="muted" style="font-size:12px">or drag it here, or paste a screenshot (Ctrl+V / long-press → Paste)</span></div></div>` : "";
  document.getElementById("dialog-fields").innerHTML = html + attachBox +
    datalist("med-list", state.data.fever_readings.map((r) => r.medication).concat(state.data.treatments.map((t) => t.medicine), state.data.medicines.filter((m) => m.category !== "supply").map((m) => m.name))) +
    datalist("vaccine-list", state.data.vaccines.map((r) => r.vaccine).concat(state.ref ? state.ref.spain_schedule.items.map((i) => i.vaccine) : [])) +
    datalist("ingredient-list", state.data.medicines.map((m) => m.active_ingredient).concat(state.data.leaflets.map((l) => l.active_ingredient))) +
    datalist("location-list", state.data.medicines.map((m) => m.location)) +
    datalist("food-list", state.data.foods.map((f) => f.food));
  const errEl = document.getElementById("dialog-error");
  errEl.textContent = "";
  const formEl = document.getElementById("dialog-form");
  // Browser time picker. An empty field gets 00:00 when entered, so typing only the hour gives HH:00;
  // leaving it without typing anything empties it again.
  formEl.querySelectorAll(".time-input").forEach((inp) => {
    let prefilled = false, typed = false;
    inp.addEventListener("focus", () => {
      if (inp.value === "" && !inp.validity.badInput) { inp.value = "00:00"; prefilled = true; typed = false; }
    });
    inp.addEventListener("keydown", (ev) => { if (/^[0-9]$/.test(ev.key) || ["ArrowUp", "ArrowDown", "Backspace", "Delete"].includes(ev.key)) typed = true; });
    inp.addEventListener("change", () => { typed = true; });   // value picked with the clock button
    inp.addEventListener("blur", () => {
      if (prefilled && !typed) inp.value = "";
      prefilled = false;
    });
  });
  const birthFields = BIRTH_BOUND_FIELDS[resource] || [];
  const applyBirthMin = () => {
    let childId = formEl.elements.child_id ? Number(formEl.elements.child_id.value) : null;
    if (resource === "treatment_doses" && formEl.elements.treatment_id) {
      childId = state.data.treatments.find((t) => t.id === Number(formEl.elements.treatment_id.value))?.child_id;
    }
    const kid = childId ? childById(childId) : null;
    birthFields.forEach((f) => { if (formEl.elements[f]) formEl.elements[f].min = kid ? kid.birth_date : ""; });
  };
  if (birthFields.length) {
    applyBirthMin();
    ["child_id", "treatment_id"].forEach((f) => formEl.elements[f] && formEl.elements[f].addEventListener("change", applyBirthMin));
  }
  if (resource === "medicines") {
    const toggle = () => formEl.querySelectorAll(".med-only").forEach((el) => { el.style.display = formEl.elements.category.value === "supply" ? "none" : ""; });
    formEl.elements.category.addEventListener("change", toggle);
    toggle();
  }

  // ---- attachments -----------------------------------------------------
  const pending = [];          // files chosen before the record exists
  let changed = false;
  const drawThumbs = () => {
    const box = document.getElementById("thumbs");
    if (!box) return;
    const saved = rowId ? attachmentsFor(resource, rowId) : [];
    const cell = (src, label, isPdf, del) => `<div class="thumb">${isPdf ? `<a href="${src}" target="_blank" class="pdf">PDF<br>${esc(label)}</a>` :
      `<a href="${src}" target="_blank"><img src="${src}" alt="${esc(label)}"></a>`}<button type="button" class="x" ${del}>×</button></div>`;
    box.innerHTML = saved.map((a) => cell(`/api/attachments/${a.id}/file`, a.filename, a.mime === "application/pdf", `data-del="${a.id}"`)).join("") +
      pending.map((p, i) => cell(p.url, p.name, p.blob.type === "application/pdf", `data-pend="${i}"`)).join("");
    box.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
      if (!confirm("Delete this attachment?")) return;
      await api("DELETE", `/api/attachments/${b.dataset.del}`);
      state.data.attachments = state.data.attachments.filter((a) => a.id !== Number(b.dataset.del));
      changed = true;
      drawThumbs();
    });
    box.querySelectorAll("[data-pend]").forEach((b) => b.onclick = () => { pending.splice(Number(b.dataset.pend), 1); drawThumbs(); });
  };
  const addFiles = async (files) => {
    errEl.textContent = "";
    for (const f of files) {
      try {
        const item = await prepareFile(f);
        if (rowId) {
          const att = await uploadAttachment(resource, rowId, item);
          state.data.attachments.push(att);
          changed = true;
        } else {
          pending.push({ ...item, url: URL.createObjectURL(item.blob) });
        }
      } catch (err) {
        errEl.textContent = `${f.name || "file"}: ${err.message}`;
      }
    }
    drawThumbs();
  };
  const input = document.getElementById("att-input");
  if (input) input.onchange = () => { addFiles([...input.files]); input.value = ""; };
  enableDrop(dlg, ATTACHABLE.has(resource) ? (files) => addFiles(files) : null);
  dlg.onpaste = ATTACHABLE.has(resource) ? (ev) => {
    const files = [...(ev.clipboardData?.items || [])].filter((it) => it.kind === "file").map((it) => it.getAsFile()).filter(Boolean);
    if (files.length) { ev.preventDefault(); addFiles(files.map((f, i) => f.name && f.name !== "image.png" ? f :
      new File([f], `screenshot-${isoDate(new Date())}-${i + 1}.png`, { type: f.type }))); }
  } : null;
  drawThumbs();
  dlg.onclose = () => { if (changed) render(); };
  if (resource === "reminders") {
    const box = document.createElement("div");
    box.className = "row";
    box.style.margin = "-4px 0 10px";
    const quick = [["Now", 0, ""], ["Tonight 20:00", 0, "20:00"], ["Tomorrow 9:00", 1, "09:00"], ["In 1 week", 7, ""], ["In 1 month", 30, ""]];
    box.innerHTML = quick.map(([l], i) => `<button type="button" class="chip" data-q="${i}">${l}</button>`).join("");
    const rform = document.getElementById("dialog-form");
    rform.elements.show_time.closest(".field").after(box);
    box.querySelectorAll("[data-q]").forEach((b) => b.onclick = () => {
      const [, days, time] = quick[Number(b.dataset.q)];
      rform.elements.show_from.value = days === 30 ? addMonths(isoDate(new Date()), 1) : addDays(isoDate(new Date()), days);
      rform.elements.show_time.value = time;
    });
  }

  const del = document.getElementById("dialog-delete");
  del.style.display = rowId ? "" : "none";
  del.onclick = async () => {
    const warn = resource === "children" ? "Delete this child AND all their records?" : "Delete this entry and its attachments?";
    if (!confirm(warn)) return;
    try { await api("DELETE", `/api/${resource}/${rowId}`); changed = false; dlg.close(); await loadAll(); render(); }
    catch (err) { errEl.textContent = err.message; }
  };
  document.getElementById("dialog-cancel").onclick = () => dlg.close();
  const form = document.getElementById("dialog-form");
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const body = {};
    let remindMonths = null;
    for (const [name, , type] of spec.fields) {
      const raw = form.elements[name].value;
      if (type === "remind_again") { remindMonths = raw ? Number(raw) : null; continue; }
      if (type === "time") {
        if (raw.trim() === "") { body[name] = ""; continue; }
        const t = normalizeTime(raw);
        if (!t) { errEl.textContent = `Time "${raw}" not understood.`; return; }
        body[name] = t;
        form.elements[name].value = t;
        continue;
      }
      if (type === "child" || type === "treatment" || type === "kitsel") body[name] = Number(raw);
      else if (type === "child_optional" || type === "number") body[name] = raw === "" ? null : Number(raw);
      else body[name] = raw;
    }
    try {
      const saved = rowId ? await api("PUT", `/api/${resource}/${rowId}`, body) : await api("POST", `/api/${resource}`, body);
      for (const p of pending) await uploadAttachment(resource, saved.id, p);
      if (remindMonths) {
        const when = addMonths(saved.date, remindMonths);
        await api("POST", "/api/reminders", { title: `${eventLabel(saved.category)}: ${saved.title}`, child_id: saved.child_id,
          show_from: addDays(when, -setting("alerts.checkup_reminder_days_before", 14)), due_date: when, repeat: "none", text: `Repeat of the ${fmtDate(saved.date)} visit` });
      }
      changed = false;
      dlg.close();
      const shownOn = calendarDateOf(resource, saved);
      if (shownOn) { state.selectedDate = shownOn; state.month = firstOfMonth(parseDate(shownOn)); }
      await loadAll();
      render();
    } catch (err) {
      errEl.textContent = err.message;
    }
  };
  dlg.showModal();
}

// Date on which a saved record appears in the calendar, so the calendar can jump to it.
function calendarDateOf(resource, row) {
  if (resource === "treatments") return row.start_date;
  if (resource === "reminders") return row.due_date || row.show_from;
  if (resource === "medicines") return null;      // only its expiry shows, jumping there would be confusing
  return ["measurements", "fever_readings", "vaccines", "notes", "foods", "treatment_doses"].includes(resource) ? row.date : null;
}

function editRow(resource, id) {
  const row = state.data[resource].find((r) => r.id === id);
  if (row) openForm(resource, row, id);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
(async function boot() {
  try {
    state.who = await (await fetch("who_lms.json")).json();
  } catch (err) {
    console.error("Failed to load WHO data", err);
  }
  try {
    const cfg = await api("GET", "/api/config");
    state.ref = cfg.config;
    state.configErrors = cfg.errors;
    state.configFiles = cfg.files;
  } catch (err) {
    console.error("Failed to load configuration", err);
    state.configErrors = [{ file: "(server)", error: err.message }];
  }
  try {
    await loadAll();
  } catch (err) {
    document.getElementById("view").innerHTML = `<p class="error">Could not reach the server: ${esc(err.message)}</p>`;
    return;
  }
  render();
  setInterval(() => { if (!document.getElementById("dialog").open) renderAlerts(); }, 60000);
})();
