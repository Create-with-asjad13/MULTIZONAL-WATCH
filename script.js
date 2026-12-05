/* ---------- 1. Configuration ---------- */
const API_URL = "https://timeapi.io/api/time/current/zone?timeZone="; // free, no API key needed
const RESYNC_MS = 5 * 60 * 1000;           // re-ask the API every 5 minutes (catches DST changes)
const STORAGE_KEY = "worldclock.zones";
const DEFAULT_ZONES = ["Asia/Kolkata", "America/New_York", "Europe/London", "Asia/Tokyo"];

const CITIES = {
  "Asia/Kolkata": "India (Delhi/Mumbai)", "Asia/Tokyo": "Tokyo", "Asia/Shanghai": "Beijing / Shanghai",
  "Asia/Dubai": "Dubai", "Asia/Singapore": "Singapore", "Asia/Karachi": "Karachi", "Asia/Dhaka": "Dhaka",
  "Asia/Seoul": "Seoul", "Asia/Bangkok": "Bangkok", "Europe/London": "London", "Europe/Paris": "Paris",
  "Europe/Berlin": "Berlin", "Europe/Moscow": "Moscow", "Africa/Cairo": "Cairo", "Africa/Lagos": "Lagos",
  "Africa/Johannesburg": "Johannesburg", "America/New_York": "New York", "America/Chicago": "Chicago",
  "America/Denver": "Denver", "America/Los_Angeles": "Los Angeles", "America/Toronto": "Toronto",
  "America/Sao_Paulo": "São Paulo", "America/Mexico_City": "Mexico City", "Australia/Sydney": "Sydney",
  "Pacific/Auckland": "Auckland", "Pacific/Honolulu": "Honolulu"
};

/* ---------- 2. State ---------- */
let zones = loadZones();   // [{tz, offset, source}]  offset = zone time minus device time (ms)
let use24h = false;

const $ = (id) => document.getElementById(id);
const clocksEl = $("clocks"), statusEl = $("status"), selectEl = $("zoneSelect");

/* ---------- 3. Storage (localStorage) ---------- */
function loadZones() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (Array.isArray(saved) && saved.length) return saved.map((tz) => ({ tz, offset: 0, source: "local" }));
  } catch (e) { /* ignore corrupted storage */ }
  return DEFAULT_ZONES.map((tz) => ({ tz, offset: 0, source: "local" }));
}
const saveZones = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(zones.map((z) => z.tz)));

/* ---------- 4. Getting the offset (API first, browser as fallback) ---------- */
// Converts the zone's wall-clock fields into "fake UTC" ms, then subtracts the device's real time.
const toOffset = (y, mo, d, h, mi, s, ms = 0) => Date.UTC(y, mo - 1, d, h, mi, s, ms) - Date.now();

async function fetchFromApi(tz) {
  const res = await fetch(API_URL + encodeURIComponent(tz));
  if (!res.ok) throw new Error("API error " + res.status);
  const d = await res.json();
  return toOffset(d.year, d.month, d.day, d.hour, d.minute, d.seconds, d.milliSeconds || 0);
}

function fetchFromBrowser(tz) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric"
  }).formatToParts(new Date());
  const v = Object.fromEntries(parts.map((p) => [p.type, +p.value]));
  return toOffset(v.year, v.month, v.day, v.hour, v.minute, v.second);
}

async function syncZone(z) {
  try {
    z.offset = await fetchFromApi(z.tz);
    z.source = "api";
  } catch (err) {
    console.warn("Falling back to browser time for", z.tz, err);
    z.offset = fetchFromBrowser(z.tz);
    z.source = "local";
  }
}

async function syncAll() {
  statusEl.className = "status";
  statusEl.textContent = "Syncing with TimeAPI.io…";
  await Promise.all(zones.map(syncZone));        // all requests run in parallel
  const failed = zones.filter((z) => z.source === "local").length;
  if (failed) {
    statusEl.className = "status error";
    statusEl.textContent = `Could not reach the API for ${failed} zone(s) — using browser time instead.`;
  } else {
    statusEl.textContent = "Synced with TimeAPI.io at " + new Date().toLocaleTimeString();
  }
  buildCards();
  tick();
}

/* ---------- 5. Rendering ---------- */
const prettyName = (tz) => CITIES[tz] || tz.split("/").pop().replace(/_/g, " ");
const roundTo15 = (ms) => Math.round(ms / 900000) * 900000;

function diffLabel(z) {
  const localUtcOffset = -new Date().getTimezoneOffset() * 60000;
  const diffMin = (roundTo15(z.offset) - roundTo15(localUtcOffset)) / 60000;
  if (diffMin === 0) return "Same as you";
  const sign = diffMin > 0 ? "+" : "−", a = Math.abs(diffMin);
  return `${sign}${Math.floor(a / 60)}h${a % 60 ? " " + (a % 60) + "m" : ""} vs you`;
}

function buildCards() {
  clocksEl.innerHTML = "";
  if (!zones.length) clocksEl.innerHTML = '<p class="empty">No clocks yet — add a city above.</p>';
  zones.forEach((z) => {
    const card = document.createElement("article");
    card.className = "card";
    card.dataset.tz = z.tz;
    card.innerHTML = `
      <button class="remove" title="Remove" aria-label="Remove ${prettyName(z.tz)}">×</button>
      <div class="city"><span class="icon"></span> ${prettyName(z.tz)}</div>
      <div class="tzname">${z.tz}</div>
      <div class="time"></div>
      <div class="date"></div>
      <div class="meta"><span>${diffLabel(z)}</span><span class="badge ${z.source}">${z.source === "api" ? "API" : "Browser"}</span></div>`;
    card.querySelector(".remove").addEventListener("click", () => removeZone(z.tz));
    clocksEl.appendChild(card);
  });
  refreshSelect();
}

// Runs every second: NO network calls, just arithmetic on the stored offset.
function tick() {
  zones.forEach((z) => {
    const card = clocksEl.querySelector(`[data-tz="${z.tz}"]`);
    if (!card) return;
    const d = new Date(Date.now() + z.offset);       // shifted date; read it with getUTC* methods
    let h = d.getUTCHours();
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    const ss = String(d.getUTCSeconds()).padStart(2, "0");
    let suffix = "";
    if (!use24h) { suffix = h >= 12 ? "PM" : "AM"; h = h % 12 || 12; }
    const hh = use24h ? String(h).padStart(2, "0") : h;
    card.querySelector(".time").innerHTML = `${hh}:${mm}:${ss}${suffix ? `<small>${suffix}</small>` : ""}`;
    card.querySelector(".date").textContent =
      d.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", day: "numeric", month: "short" });
    const isDay = d.getUTCHours() >= 6 && d.getUTCHours() < 18;
    card.classList.toggle("day", isDay);
    card.classList.toggle("night", !isDay);
    card.querySelector(".icon").textContent = isDay ? "☀️" : "🌙";
  });
}

/* ---------- 6. User actions ---------- */
function refreshSelect() {
  const taken = new Set(zones.map((z) => z.tz));
  selectEl.innerHTML = Object.keys(CITIES).filter((tz) => !taken.has(tz))
    .map((tz) => `<option value="${tz}">${CITIES[tz]} (${tz})</option>`).join("");
  $("addBtn").disabled = !selectEl.value;
}

async function addZone() {
  const tz = selectEl.value;
  if (!tz || zones.some((z) => z.tz === tz)) return;
  const z = { tz, offset: 0, source: "local" };
  zones.push(z);
  saveZones();
  await syncZone(z);
  buildCards();
  tick();
}

function removeZone(tz) {
  zones = zones.filter((z) => z.tz !== tz);
  saveZones();
  buildCards();
}

$("addBtn").addEventListener("click", addZone);
$("formatBtn").addEventListener("click", () => {
  use24h = !use24h;
  $("formatBtn").textContent = use24h ? "12h" : "24h";
  tick();
});

/* ---------- 7. Start ---------- */
$("localInfo").textContent = "Your time zone: " + Intl.DateTimeFormat().resolvedOptions().timeZone;
refreshSelect();
syncAll();
setInterval(tick, 1000);          // update the display every second
setInterval(syncAll, RESYNC_MS);  // re-sync with the API every 5 minutes