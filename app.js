import { initSyncAdapter, syncNow as syncNowAdapter } from "./sync-adapter.js";

const DB_NAME = "quantivo-db";
const DB_VERSION = 2;
const STORES = [
  "trades",
  "notes",
  "playbooks",
  "settings",
  "reports",
  "changeQueue",
  "calendar",
  "journal",
  "analytics",
  "replays",
  "edges",
  "goals",
  "risk"
];

const MODULES = [
  "Dashboard",
  "Trades",
  "Calendar",
  "Daily Journal",
  "Notes",
  "Analytics",
  "Reports",
  "Trade Replay",
  "Edge Finder",
  "Goals",
  "Playbooks",
  "Risk Tools",
  "Settings"
];

let db;
let deferredPrompt = null;
let activeModule = "Dashboard";
let saveTimer;
let saveStatusTimer;
let reminderTimer;

const dom = {
  nav: document.getElementById("module-nav"),
  container: document.getElementById("module-container"),
  installBtn: document.getElementById("install-btn"),
  installBanner: document.getElementById("install-banner"),
  bannerInstall: document.getElementById("banner-install"),
  bannerDismiss: document.getElementById("banner-dismiss"),
  offlineBadge: document.getElementById("offline-badge"),
  saveStatus: document.getElementById("save-status"),
  palette: document.getElementById("command-palette"),
  paletteInput: document.getElementById("palette-input"),
  paletteList: document.getElementById("palette-list"),
  commandBtn: document.getElementById("command-btn")
};

init().catch((err) => {
  console.error(err);
  dom.container.innerHTML = `<section class="card"><h3>Startup Error</h3><p>${String(err)}</p></section>`;
});

async function init() {
  db = await openDatabase();
  const registration = await registerServiceWorker();
  await initializeDefaults();
  startReminderScheduler();
  if (registration) {
    await initSyncAdapter({
      getRegistration: async () => registration,
      getSyncConfig: async () => (await requestPromise(tx("settings").get("syncConfig")))?.value,
      getQueue: async () => getAll("changeQueue"),
      clearQueue: clearChangeQueue,
      onStatus: (message) => setSaveStatus(message)
    });
  }
  applyOnlineState();
  renderNav();
  await renderModule(activeModule);
  bindGlobalEvents();
  await updateStorageUsage();
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const instance = req.result;
      STORES.forEach((store) => {
        if (!instance.objectStoreNames.contains(store)) {
          instance.createObjectStore(store, { keyPath: "id" });
        }
      });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(store, mode = "readonly") {
  return db.transaction(store, mode).objectStore(store);
}

async function initializeDefaults() {
  const theme = await requestPromise(tx("settings").get("theme"));
  if (!theme) {
    await requestPromise(tx("settings", "readwrite").put({ id: "theme", value: "light" }));
  }
  const reminders = await requestPromise(tx("settings").get("reminders"));
  if (!reminders) {
    await requestPromise(
      tx("settings", "readwrite").put({
        id: "reminders",
        value: {
          review: { enabled: false, time: "18:00", lastSentDate: "" },
          journal: { enabled: false, time: "20:00", lastSentDate: "" }
        }
      })
    );
  }
  const syncConfig = await requestPromise(tx("settings").get("syncConfig"));
  if (!syncConfig) {
    await requestPromise(
      tx("settings", "readwrite").put({
        id: "syncConfig",
        value: {
          enabled: false,
          endpoint: "https://example.com/api/quantivo/sync",
          apiKey: ""
        }
      })
    );
  }
}

function setSaveStatus(message, transient = true) {
  dom.saveStatus.textContent = message;
  if (saveStatusTimer) clearTimeout(saveStatusTimer);
  if (transient) {
    saveStatusTimer = setTimeout(() => {
      dom.saveStatus.textContent = "Saved";
    }, 1300);
  }
}

async function putItem(store, value) {
  const payload = { ...value, updatedAt: Date.now() };
  await requestPromise(tx(store, "readwrite").put(payload));
  await queueChange("upsert", store, payload.id);
}

function requestPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getAll(store) {
  const items = await requestPromise(tx(store).getAll());
  return Array.isArray(items) ? items : [];
}

async function deleteAllData() {
  await Promise.all(
    STORES.map((store) => requestPromise(tx(store, "readwrite").clear()))
  );
}

function renderNav() {
  dom.nav.innerHTML = "";
  MODULES.forEach((module) => {
    const btn = document.createElement("button");
    btn.className = `nav-btn ${module === activeModule ? "active" : ""}`;
    btn.textContent = module;
    btn.onclick = async () => {
      activeModule = module;
      renderNav();
      await renderModule(module);
    };
    dom.nav.append(btn);
  });
}

async function renderModule(module) {
  switch (module) {
    case "Dashboard":
      return renderDashboard();
    case "Trades":
      return renderTrades();
    case "Calendar":
      return renderCalendar();
    case "Daily Journal":
      return renderJournal();
    case "Notes":
      return renderNotes();
    case "Analytics":
      return renderAnalytics();
    case "Playbooks":
      return renderPlaybooks();
    case "Reports":
      return renderReports();
    case "Trade Replay":
      return renderTradeReplay();
    case "Edge Finder":
      return renderEdgeFinder();
    case "Goals":
      return renderGoals();
    case "Risk Tools":
      return renderRiskTools();
    case "Settings":
      return renderSettings();
    default:
      return renderSimpleModule(module);
  }
}

async function renderDashboard() {
  const t = document.getElementById("dashboard-template");
  dom.container.innerHTML = "";
  dom.container.append(t.content.cloneNode(true));
  const [trades, notes, playbooks] = await Promise.all([getAll("trades"), getAll("notes"), getAll("playbooks")]);
  document.getElementById("metric-trades").textContent = String(trades.length);
  document.getElementById("metric-notes").textContent = String(notes.length);
  document.getElementById("metric-playbooks").textContent = String(playbooks.length);
  const queue = await getAll("changeQueue");
  const card = document.createElement("section");
  card.className = "card";
  card.innerHTML = `<h3>Sync Queue</h3><p>${queue.length} queued changes pending remote sync.</p>`;
  dom.container.append(card);
}

async function renderTrades() {
  const trades = await getAll("trades");
  dom.container.innerHTML = `
    <section class="card">
      <h3>Trades</h3>
      <form id="trade-form" class="grid cols-3">
        <label>Symbol<input name="symbol" required placeholder="AAPL" /></label>
        <label>PnL<input name="pnl" type="number" step="0.01" required /></label>
        <label>Strategy<input name="strategy" placeholder="Breakout" /></label>
      </form>
    </section>
    <section class="card">
      <h3>Recent Trades</h3>
      <div id="trade-list"></div>
    </section>
  `;
  const form = document.getElementById("trade-form");
  const list = document.getElementById("trade-list");
  form.addEventListener("input", () => autoSaveForm("trade-form", async (data) => {
    if (!data.symbol || data.pnl === "") return;
    await putItem("trades", {
      id: crypto.randomUUID(),
      symbol: data.symbol.toUpperCase(),
      pnl: Number(data.pnl),
      strategy: data.strategy || ""
    });
    form.reset();
    await renderTrades();
  }));
  list.innerHTML = trades.length
    ? trades
        .slice(-20)
        .reverse()
        .map((t) => `<article class="card"><strong>${t.symbol}</strong> | ${t.strategy || "N/A"} | PnL ${t.pnl}</article>`)
        .join("")
    : `<p class="text-muted">No trades yet.</p>`;
}

async function renderNotes() {
  const notes = await getAll("notes");
  dom.container.innerHTML = `
    <section class="card">
      <h3>Daily Journal & Notes</h3>
      <label>Write Note<textarea id="note-input" rows="5" placeholder="What happened in today's session?"></textarea></label>
      <button id="save-note" class="button button-primary">Save Note</button>
    </section>
    <section class="card">
      <h3>Saved Notes</h3>
      <div id="note-list"></div>
    </section>
  `;
  document.getElementById("save-note").onclick = async () => {
    const text = document.getElementById("note-input").value.trim();
    if (!text) return;
    await putItem("notes", { id: crypto.randomUUID(), text });
    setSaveStatus("Note saved");
    await renderNotes();
  };
  document.getElementById("note-list").innerHTML = notes.length
    ? notes
        .slice(-20)
        .reverse()
        .map((n) => `<article class="card">${escapeHtml(n.text)}</article>`)
        .join("")
    : `<p class="text-muted">No notes yet.</p>`;
}

async function renderCalendar() {
  const events = await getAll("calendar");
  dom.container.innerHTML = `
    <section class="card">
      <h3>Calendar</h3>
      <div class="grid cols-3">
        <label>Date<input id="cal-date" type="date" /></label>
        <label>Title<input id="cal-title" placeholder="Trade review session" /></label>
        <label>Type
          <select id="cal-type">
            <option value="review">Review</option>
            <option value="setup">Setup</option>
            <option value="meeting">Meeting</option>
          </select>
        </label>
      </div>
      <button id="save-event" class="button button-primary">Save Event</button>
    </section>
    <section class="card"><h3>Upcoming Events</h3><div id="calendar-list"></div></section>
  `;
  document.getElementById("save-event").onclick = async () => {
    const date = document.getElementById("cal-date").value;
    const title = document.getElementById("cal-title").value.trim();
    const type = document.getElementById("cal-type").value;
    if (!date || !title) return;
    await putItem("calendar", { id: crypto.randomUUID(), date, title, type });
    setSaveStatus("Calendar event saved");
    await renderCalendar();
  };
  document.getElementById("calendar-list").innerHTML = events.length
    ? events
        .slice()
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((e) => `<article class="card"><strong>${escapeHtml(e.date)}</strong> | ${escapeHtml(e.title)} (${escapeHtml(e.type)})</article>`)
        .join("")
    : `<p class="text-muted">No events yet.</p>`;
}

async function renderJournal() {
  const entries = await getAll("journal");
  dom.container.innerHTML = `
    <section class="card">
      <h3>Daily Journal</h3>
      <label>Session Date<input id="journal-date" type="date" /></label>
      <label>Execution Grade (1-10)<input id="journal-grade" type="number" min="1" max="10" value="7" /></label>
      <label>Reflection<textarea id="journal-body" rows="5" placeholder="What did I do well? What can improve?"></textarea></label>
      <button id="save-journal" class="button button-primary">Save Entry</button>
    </section>
    <section class="card"><h3>Journal Log</h3><div id="journal-list"></div></section>
  `;
  document.getElementById("save-journal").onclick = async () => {
    const date = document.getElementById("journal-date").value;
    const grade = Number(document.getElementById("journal-grade").value || 0);
    const body = document.getElementById("journal-body").value.trim();
    if (!date || !body) return;
    await putItem("journal", { id: crypto.randomUUID(), date, grade, body });
    setSaveStatus("Journal saved");
    await renderJournal();
  };
  document.getElementById("journal-list").innerHTML = entries.length
    ? entries
        .slice()
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((j) => `<article class="card"><strong>${escapeHtml(j.date)}</strong> | Grade ${j.grade}<p>${escapeHtml(j.body)}</p></article>`)
        .join("")
    : `<p class="text-muted">No journal entries yet.</p>`;
}

async function renderAnalytics() {
  const trades = await getAll("trades");
  const wins = trades.filter((t) => Number(t.pnl) > 0).length;
  const losses = trades.filter((t) => Number(t.pnl) <= 0).length;
  const totalPnl = trades.reduce((sum, t) => sum + (Number(t.pnl) || 0), 0);
  const winRate = trades.length ? ((wins / trades.length) * 100).toFixed(1) : "0.0";
  await putItem("analytics", {
    id: `snapshot-${Date.now()}`,
    wins,
    losses,
    totalPnl,
    winRate: Number(winRate)
  });
  dom.container.innerHTML = `
    <section class="grid cols-3">
      <article class="card"><h3>Win Rate</h3><p>${winRate}%</p></article>
      <article class="card"><h3>Total PnL</h3><p>${totalPnl.toFixed(2)}</p></article>
      <article class="card"><h3>Trade Count</h3><p>${trades.length}</p></article>
    </section>
    <section class="card"><h3>Insights</h3><p class="text-muted">Winning trades: ${wins} | Losing trades: ${losses}</p></section>
  `;
}

async function renderPlaybooks() {
  const playbooks = await getAll("playbooks");
  dom.container.innerHTML = `
    <section class="card">
      <h3>Playbooks</h3>
      <label>Playbook Name<input id="playbook-name" placeholder="Opening Range Breakout" /></label>
      <label>Rules<textarea id="playbook-rules" rows="4" placeholder="Entry, risk, exit checklist"></textarea></label>
      <button id="save-playbook" class="button button-primary">Save Playbook</button>
    </section>
    <section class="card">
      <h3>Playbook Library</h3>
      <div id="playbook-list"></div>
    </section>
  `;
  document.getElementById("save-playbook").onclick = async () => {
    const name = document.getElementById("playbook-name").value.trim();
    const rules = document.getElementById("playbook-rules").value.trim();
    if (!name) return;
    await putItem("playbooks", { id: crypto.randomUUID(), name, rules });
    setSaveStatus("Playbook saved");
    await renderPlaybooks();
  };
  document.getElementById("playbook-list").innerHTML = playbooks.length
    ? playbooks
        .map((p) => `<article class="card"><strong>${escapeHtml(p.name)}</strong><p>${escapeHtml(p.rules || "")}</p></article>`)
        .join("")
    : `<p class="text-muted">No playbooks yet.</p>`;
}

async function renderReports() {
  const reports = await getAll("reports");
  dom.container.innerHTML = `
    <section class="card">
      <h3>Reports</h3>
      <p class="text-muted">Store snapshots and insights for post-session review.</p>
      <button id="create-report" class="button button-primary">Create Report Snapshot</button>
    </section>
    <section class="card">
      <h3>Saved Reports</h3>
      <div id="report-list"></div>
    </section>
  `;
  document.getElementById("create-report").onclick = async () => {
    const trades = await getAll("trades");
    const totalPnl = trades.reduce((sum, t) => sum + (Number(t.pnl) || 0), 0);
    const report = {
      id: crypto.randomUUID(),
      title: `Report ${new Date().toLocaleString()}`,
      totalTrades: trades.length,
      totalPnl
    };
    await putItem("reports", report);
    setSaveStatus("Report created");
    await renderReports();
  };
  document.getElementById("report-list").innerHTML = reports.length
    ? reports
        .slice()
        .reverse()
        .map((r) => `<article class="card"><strong>${escapeHtml(r.title)}</strong><p>Trades: ${r.totalTrades} | PnL: ${r.totalPnl}</p></article>`)
        .join("")
    : `<p class="text-muted">No reports saved.</p>`;
}

async function renderTradeReplay() {
  const replays = await getAll("replays");
  dom.container.innerHTML = `
    <section class="card">
      <h3>Trade Replay</h3>
      <label>Trade ID / Symbol<input id="replay-ref" placeholder="AAPL-2026-04-24" /></label>
      <label>Replay Notes<textarea id="replay-notes" rows="4" placeholder="Walkthrough, timing, and decision points"></textarea></label>
      <button id="save-replay" class="button button-primary">Save Replay</button>
    </section>
    <section class="card"><h3>Replay Library</h3><div id="replay-list"></div></section>
  `;
  document.getElementById("save-replay").onclick = async () => {
    const ref = document.getElementById("replay-ref").value.trim();
    const notes = document.getElementById("replay-notes").value.trim();
    if (!ref || !notes) return;
    await putItem("replays", { id: crypto.randomUUID(), ref, notes });
    setSaveStatus("Replay saved");
    await renderTradeReplay();
  };
  document.getElementById("replay-list").innerHTML = replays.length
    ? replays
        .slice()
        .reverse()
        .map((r) => `<article class="card"><strong>${escapeHtml(r.ref)}</strong><p>${escapeHtml(r.notes)}</p></article>`)
        .join("")
    : `<p class="text-muted">No replays yet.</p>`;
}

async function renderEdgeFinder() {
  const edges = await getAll("edges");
  dom.container.innerHTML = `
    <section class="card">
      <h3>Edge Finder</h3>
      <label>Pattern<input id="edge-pattern" placeholder="Morning breakout + volume spike" /></label>
      <label>Confidence (1-10)<input id="edge-confidence" type="number" min="1" max="10" value="7" /></label>
      <button id="save-edge" class="button button-primary">Save Edge</button>
    </section>
    <section class="card"><h3>Edge Library</h3><div id="edge-list"></div></section>
  `;
  document.getElementById("save-edge").onclick = async () => {
    const pattern = document.getElementById("edge-pattern").value.trim();
    const confidence = Number(document.getElementById("edge-confidence").value || 0);
    if (!pattern) return;
    await putItem("edges", { id: crypto.randomUUID(), pattern, confidence });
    setSaveStatus("Edge saved");
    await renderEdgeFinder();
  };
  document.getElementById("edge-list").innerHTML = edges.length
    ? edges
        .slice()
        .reverse()
        .map((e) => `<article class="card"><strong>${escapeHtml(e.pattern)}</strong> | Confidence ${e.confidence}/10</article>`)
        .join("")
    : `<p class="text-muted">No edge records yet.</p>`;
}

async function renderGoals() {
  const goals = await getAll("goals");
  dom.container.innerHTML = `
    <section class="card">
      <h3>Goals</h3>
      <label>Goal<input id="goal-title" placeholder="Follow playbook checklist for 10 sessions" /></label>
      <label>Target Date<input id="goal-date" type="date" /></label>
      <button id="save-goal" class="button button-primary">Save Goal</button>
    </section>
    <section class="card"><h3>Goal Tracker</h3><div id="goal-list"></div></section>
  `;
  document.getElementById("save-goal").onclick = async () => {
    const title = document.getElementById("goal-title").value.trim();
    const dueDate = document.getElementById("goal-date").value;
    if (!title) return;
    await putItem("goals", { id: crypto.randomUUID(), title, dueDate, completed: false });
    setSaveStatus("Goal saved");
    await renderGoals();
  };
  document.getElementById("goal-list").innerHTML = goals.length
    ? goals
        .map((g) => `<article class="card"><strong>${escapeHtml(g.title)}</strong><p>Due: ${escapeHtml(g.dueDate || "N/A")} | ${g.completed ? "Done" : "Active"}</p></article>`)
        .join("")
    : `<p class="text-muted">No goals yet.</p>`;
}

async function renderRiskTools() {
  const risks = await getAll("risk");
  dom.container.innerHTML = `
    <section class="card">
      <h3>Risk Tools</h3>
      <div class="grid cols-3">
        <label>Account Size<input id="risk-account" type="number" step="0.01" placeholder="100000" /></label>
        <label>Risk %<input id="risk-percent" type="number" step="0.01" placeholder="1" /></label>
        <label>Stop Distance<input id="risk-stop" type="number" step="0.01" placeholder="2.5" /></label>
      </div>
      <button id="calc-risk" class="button button-primary">Save Risk Calculation</button>
    </section>
    <section class="card"><h3>Risk History</h3><div id="risk-list"></div></section>
  `;
  document.getElementById("calc-risk").onclick = async () => {
    const account = Number(document.getElementById("risk-account").value || 0);
    const riskPercent = Number(document.getElementById("risk-percent").value || 0);
    const stop = Number(document.getElementById("risk-stop").value || 0);
    if (!account || !riskPercent || !stop) return;
    const maxRiskDollars = account * (riskPercent / 100);
    const size = maxRiskDollars / stop;
    await putItem("risk", { id: crypto.randomUUID(), account, riskPercent, stop, maxRiskDollars, size });
    setSaveStatus("Risk calculation saved");
    await renderRiskTools();
  };
  document.getElementById("risk-list").innerHTML = risks.length
    ? risks
        .slice()
        .reverse()
        .map((r) => `<article class="card">Risk $${r.maxRiskDollars.toFixed(2)} | Position ${r.size.toFixed(2)} units</article>`)
        .join("")
    : `<p class="text-muted">No risk calculations yet.</p>`;
}

function renderSimpleModule(module) {
  dom.container.innerHTML = `
    <section class="card">
      <h3>${module}</h3>
      <p class="text-muted">${module} module is active in this MVP shell and ready for deeper workflows.</p>
    </section>
  `;
}

async function renderSettings() {
  const theme = (await requestPromise(tx("settings").get("theme")))?.value || "light";
  const reminders = (await requestPromise(tx("settings").get("reminders")))?.value || {
    review: { enabled: false, time: "18:00" },
    journal: { enabled: false, time: "20:00" }
  };
  const syncConfig = (await requestPromise(tx("settings").get("syncConfig")))?.value || {
    enabled: false,
    endpoint: "https://example.com/api/quantivo/sync",
    apiKey: ""
  };
  document.body.dataset.theme = theme;

  dom.container.innerHTML = `
    <section class="card grid">
      <h3>Settings</h3>
      <label>Theme Mode
        <select id="theme-select">
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));">
        <button id="export-backup" class="button">Export Backup</button>
        <button id="import-merge" class="button">Import Merge</button>
        <button id="import-overwrite" class="button">Import Overwrite</button>
        <button id="install-app-settings" class="button">Install App</button>
        <button id="clear-data" class="button danger">Clear Data</button>
      </div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));">
        <button id="notify-review" class="button">Review Reminder</button>
        <button id="notify-journal" class="button">Journal Reminder</button>
      </div>
      <section class="card">
        <h3>Scheduled Reminders</h3>
        <div class="grid cols-3">
          <label><input id="review-enabled" type="checkbox" /> Enable Review Reminder</label>
          <label>Review Time<input id="review-time" type="time" /></label>
          <span></span>
          <label><input id="journal-enabled" type="checkbox" /> Enable Journal Reminder</label>
          <label>Journal Time<input id="journal-time" type="time" /></label>
        </div>
        <button id="save-reminders" class="button">Save Reminder Schedule</button>
      </section>
      <section class="card">
        <h3>Sync Adapter (Preparation)</h3>
        <label><input id="sync-enabled" type="checkbox" /> Enable remote sync attempts while online</label>
        <label>Sync endpoint<input id="sync-endpoint" placeholder="https://api.example.com/sync" /></label>
        <label>API key (optional)<input id="sync-apikey" placeholder="Bearer token or API key" /></label>
        <button id="save-sync-config" class="button">Save Sync Config</button>
        <button id="sync-now" class="button">Sync Now</button>
      </section>
      <input id="backup-input" type="file" accept="application/json" class="hidden" />
      <p id="storage-usage" class="text-muted">Storage usage: calculating...</p>
    </section>
  `;

  const select = document.getElementById("theme-select");
  select.value = theme;
  select.onchange = async () => {
    await putItem("settings", { id: "theme", value: select.value });
    document.body.dataset.theme = select.value;
    setSaveStatus("Theme updated");
  };

  document.getElementById("export-backup").onclick = exportBackup;
  document.getElementById("import-merge").onclick = () => triggerImport("merge");
  document.getElementById("import-overwrite").onclick = () => triggerImport("overwrite");
  document.getElementById("notify-review").onclick = () =>
    scheduleLocalNotification("Review Reminder", "Time to review your latest reports and execution quality.");
  document.getElementById("notify-journal").onclick = () =>
    scheduleLocalNotification("Journal Reminder", "Capture your trading notes while the session is still fresh.");
  document.getElementById("review-enabled").checked = !!reminders.review.enabled;
  document.getElementById("review-time").value = reminders.review.time || "18:00";
  document.getElementById("journal-enabled").checked = !!reminders.journal.enabled;
  document.getElementById("journal-time").value = reminders.journal.time || "20:00";
  document.getElementById("save-reminders").onclick = saveReminderSettings;
  document.getElementById("sync-enabled").checked = !!syncConfig.enabled;
  document.getElementById("sync-endpoint").value = syncConfig.endpoint || "";
  document.getElementById("sync-apikey").value = syncConfig.apiKey || "";
  document.getElementById("save-sync-config").onclick = saveSyncSettings;
  document.getElementById("sync-now").onclick = syncNow;
  document.getElementById("clear-data").onclick = async () => {
    if (!confirm("Clear all local Quantivo data?")) return;
    await deleteAllData();
    setSaveStatus("Data cleared");
    await renderSettings();
  };
  document.getElementById("install-app-settings").onclick = promptInstall;
  await updateStorageUsage();
}

function autoSaveForm(formId, callback) {
  if (saveTimer) clearTimeout(saveTimer);
  setSaveStatus("Saving...", false);
  saveTimer = setTimeout(async () => {
    const form = document.getElementById(formId);
    const data = Object.fromEntries(new FormData(form).entries());
    await callback(data);
    setSaveStatus("Saved");
  }, 450);
}

async function queueChange(type, store, key) {
  await requestPromise(
    tx("changeQueue", "readwrite").put({
      id: crypto.randomUUID(),
      type,
      store,
      key,
      createdAt: Date.now()
    })
  );
}

async function exportBackup() {
  const payload = {};
  for (const store of STORES) {
    payload[store] = await getAll(store);
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "quantivo-backup.json";
  a.click();
  URL.revokeObjectURL(url);
  setSaveStatus("Backup exported");
}

function triggerImport(mode) {
  const input = document.getElementById("backup-input");
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    const text = await file.text();
    const data = JSON.parse(text);
    await importBackup(data, mode);
    setSaveStatus(`Backup imported (${mode})`);
    await renderModule(activeModule);
  };
  input.click();
}

async function importBackup(data, mode) {
  if (mode === "overwrite") {
    await deleteAllData();
  }
  for (const store of STORES) {
    const rows = Array.isArray(data[store]) ? data[store] : [];
    for (const row of rows) {
      await requestPromise(tx(store, "readwrite").put(row));
    }
  }
}

function bindGlobalEvents() {
  window.addEventListener("online", applyOnlineState);
  window.addEventListener("offline", applyOnlineState);

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
    dom.installBtn.classList.remove("hidden");
    dom.installBanner.classList.remove("hidden");
  });

  dom.installBtn.onclick = promptInstall;
  dom.bannerInstall.onclick = promptInstall;
  dom.bannerDismiss.onclick = () => dom.installBanner.classList.add("hidden");

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    dom.installBtn.classList.add("hidden");
    dom.installBanner.classList.add("hidden");
  });

  window.addEventListener("online", async () => {
    await syncNow();
  });

  document.addEventListener("keydown", (event) => {
    const cmdKey = event.ctrlKey || event.metaKey;
    if (cmdKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      togglePalette(true);
    }
    if (event.key === "Escape") {
      togglePalette(false);
    }
    if (cmdKey && event.key.toLowerCase() === "s") {
      event.preventDefault();
      setSaveStatus("All changes auto-saved");
    }
  });

  dom.commandBtn.onclick = () => togglePalette(true);
  dom.paletteInput.oninput = renderPaletteList;
  dom.palette.onclick = (event) => {
    if (event.target === dom.palette) togglePalette(false);
  };
}

function renderPaletteList() {
  const query = dom.paletteInput.value.trim().toLowerCase();
  const commands = [
    ...MODULES.map((name) => ({ label: `Go to ${name}`, action: async () => navigateModule(name) })),
    { label: "Export backup", action: exportBackup },
    { label: "Install app", action: promptInstall },
    { label: "Toggle theme", action: toggleTheme }
  ];
  dom.paletteList.innerHTML = "";
  commands
    .filter((c) => !query || c.label.toLowerCase().includes(query))
    .forEach((command) => {
      const li = document.createElement("li");
      li.innerHTML = `<button class="button button-ghost">${command.label}</button>`;
      li.firstElementChild.onclick = async () => {
        await command.action();
        togglePalette(false);
      };
      dom.paletteList.append(li);
    });
}

async function navigateModule(name) {
  activeModule = name;
  renderNav();
  await renderModule(name);
}

async function toggleTheme() {
  const current = document.body.dataset.theme === "dark" ? "dark" : "light";
  const next = current === "dark" ? "light" : "dark";
  document.body.dataset.theme = next;
  await putItem("settings", { id: "theme", value: next });
  setSaveStatus("Theme toggled");
}

function togglePalette(open) {
  dom.palette.classList.toggle("hidden", !open);
  if (open) {
    dom.paletteInput.value = "";
    renderPaletteList();
    dom.paletteInput.focus();
  }
}

function applyOnlineState() {
  const offline = !navigator.onLine;
  dom.offlineBadge.classList.toggle("hidden", !offline);
}

async function promptInstall() {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register("service-worker.js");
    return registration;
  } catch (error) {
    console.warn("Service worker registration failed:", error);
  }
  return null;
}

async function clearChangeQueue() {
  await requestPromise(tx("changeQueue", "readwrite").clear());
}

async function scheduleLocalNotification(title, body) {
  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    alert("Notifications are not supported on this device.");
    return;
  }
  if (Notification.permission === "default") {
    await Notification.requestPermission();
  }
  if (Notification.permission !== "granted") {
    alert("Notification permission is required.");
    return;
  }
  const registration = await navigator.serviceWorker.ready;
  await registration.showNotification(title, {
    body,
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    tag: `quantivo-${title.toLowerCase().replace(/\s+/g, "-")}`
  });
}

async function saveReminderSettings() {
  const reminderValue = {
    review: {
      enabled: document.getElementById("review-enabled").checked,
      time: document.getElementById("review-time").value || "18:00",
      lastSentDate: ""
    },
    journal: {
      enabled: document.getElementById("journal-enabled").checked,
      time: document.getElementById("journal-time").value || "20:00",
      lastSentDate: ""
    }
  };
  await putItem("settings", { id: "reminders", value: reminderValue });
  setSaveStatus("Reminder schedule updated");
}

function startReminderScheduler() {
  if (reminderTimer) clearInterval(reminderTimer);
  reminderTimer = setInterval(async () => {
    await checkDueReminders();
  }, 60 * 1000);
  checkDueReminders().catch(() => {});
}

async function checkDueReminders() {
  const row = await requestPromise(tx("settings").get("reminders"));
  if (!row?.value) return;
  const reminders = row.value;
  const now = new Date();
  const nowTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const today = now.toISOString().slice(0, 10);
  const entries = [
    {
      key: "review",
      title: "Review Reminder",
      body: "Time to review your latest reports and execution quality."
    },
    {
      key: "journal",
      title: "Journal Reminder",
      body: "Capture your trading notes while the session is still fresh."
    }
  ];
  let updated = false;
  for (const entry of entries) {
    const cfg = reminders[entry.key];
    if (!cfg?.enabled) continue;
    if (cfg.time !== nowTime) continue;
    if (cfg.lastSentDate === today) continue;
    await scheduleLocalNotification(entry.title, entry.body);
    cfg.lastSentDate = today;
    updated = true;
  }
  if (updated) {
    await requestPromise(tx("settings", "readwrite").put({ id: "reminders", value: reminders }));
  }
}

async function saveSyncSettings() {
  const value = {
    enabled: document.getElementById("sync-enabled").checked,
    endpoint: document.getElementById("sync-endpoint").value.trim(),
    apiKey: document.getElementById("sync-apikey").value.trim()
  };
  await putItem("settings", { id: "syncConfig", value });
  setSaveStatus("Sync configuration saved");
}

async function syncNow() {
  if (!("serviceWorker" in navigator) || !navigator.onLine) return;
  const registration = await navigator.serviceWorker.ready;
  await syncNowAdapter({
    registration,
    getSyncConfig: async () => (await requestPromise(tx("settings").get("syncConfig")))?.value,
    getQueue: async () => getAll("changeQueue")
  });
}

async function updateStorageUsage() {
  const usageEl = document.getElementById("storage-usage");
  if (!usageEl || !navigator.storage?.estimate) return;
  const { usage = 0, quota = 0 } = await navigator.storage.estimate();
  const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(2);
  usageEl.textContent = `Storage usage: ${mb(usage)} MB / ${mb(quota)} MB`;
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
