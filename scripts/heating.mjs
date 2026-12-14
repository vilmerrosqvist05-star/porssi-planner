// Floor heating by spot price, through the unofficial MELCloud API (classic app.melcloud.com).
//
//   node scripts/heating.mjs check   Log in and describe the heat pump. Changes nothing.
//   node scripts/heating.mjs run     Work out this hour's setpoint; change it only if HEAT_CONTROL=on.
//   node scripts/heating.mjs plan    Print today's and tomorrow's plan from prices alone (no login).
//   node scripts/heating.mjs reset   Put the setpoint back to HEAT_BASE.
//
// Secrets (never printed): MELCLOUD_EMAIL, MELCLOUD_PASSWORD.
// Settings (repository variables, all optional):
//   HEAT_CONTROL  "on" to really change the heating; anything else is a dry run   (default off)
//   HEAT_BASE     normal room setpoint, °C                                        (21)
//   HEAT_BOOST    added in the cheapest hours, °C                                  (1.5)
//   HEAT_DROP     taken off in the most expensive hours, °C                        (1)
//   HEAT_MIN      never set lower than this, °C                                    (19)
//   HEAT_MAX      never set higher than this, °C                                   (23)
//   CHEAP_HOURS   cheapest hours per 24 h that get the boost                       (6)
//   DEAR_HOURS    dearest hours per 24 h that get the drop                         (4)
//   MIN_SPREAD    do nothing when the 24 h around differ less than this, c/kWh     (3)
//   ZONE          heating zone to control, 1 or 2                                  (1)
//   DEVICE_INDEX  which MELCloud device, if there are several (from "check")       (0)
//
// The repository is public, so its Action logs are public: this script prints no names,
// addresses, serial numbers or account details, only temperatures and modes.

const BASE_URL = "https://app.melcloud.com/Mitsubishi.Wifi.Client";
const TZ = "Europe/Helsinki";
const env = (k, d) => (process.env[k] ?? "").trim() || d;
const num = (k, d) => { const v = Number(env(k, "")); return Number.isFinite(v) && env(k, "") !== "" ? v : d; };

export const settings = () => ({
  control: env("HEAT_CONTROL", "off").toLowerCase() === "on",
  base: num("HEAT_BASE", 21),
  boost: num("HEAT_BOOST", 1.5),
  drop: num("HEAT_DROP", 1),
  min: num("HEAT_MIN", 19),
  max: num("HEAT_MAX", 23),
  cheapHours: num("CHEAP_HOURS", 6),
  dearHours: num("DEAR_HOURS", 4),
  minSpread: num("MIN_SPREAD", 3) / 100, // c/kWh -> €/kWh
  zone: num("ZONE", 1) === 2 ? 2 : 1,
  deviceIndex: num("DEVICE_INDEX", 0),
});

// ---------- prices ----------

const PAGES_PRICES = "https://vilmerrosqvist05-star.github.io/porssi-planner/prices.json";

// Returns [{t: ms, p: €/kWh}] on a 15-minute grid.
async function loadPrices() {
  const rows = [];
  try {
    const r = await fetch(PAGES_PRICES, { cache: "no-store" });
    if (r.ok) {
      const d = await r.json();
      const s = Date.parse(d.start), step = d.stepMin * 60000;
      d.prices.forEach((p, i) => rows.push({ t: s + i * step, p }));
    }
  } catch (e) { console.log("site prices not available:", e.message); }
  const now = Date.now();
  if (!rows.some(x => x.t <= now && now < x.t + 15 * 60000)) {
    rows.length = 0;
    const r = await fetch("https://api.spot-hinta.fi/TodayAndDayForward", { headers: { "user-agent": "porssi-planner" } });
    if (!r.ok) throw new Error("price fetch failed " + r.status);
    for (const x of await r.json()) rows.push({ t: Date.parse(x.DateTime), p: +x.PriceNoTax });
  }
  return rows.filter(x => Number.isFinite(x.t) && Number.isFinite(x.p)).sort((a, b) => a.t - b.t);
}

const fmtDay = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const fmtHour = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// Average the quarter-hours into whole hours; returns [{t, day, hour, p}].
export function hourly(rows) {
  const H = 3600000, by = new Map();
  for (const x of rows) {
    const t = Math.floor(x.t / H) * H; // Finland is a whole-hour offset from UTC
    if (!by.has(t)) by.set(t, []);
    by.get(t).push(x.p);
  }
  return [...by].map(([t, ps]) => ({ t, day: fmtDay.format(t), hour: fmtHour.format(t), p: ps.reduce((a, b) => a + b, 0) / ps.length }));
}

// For each hour: "cheap" (+boost), "dear" (-drop) or "normal". Each hour is ranked against the
// 24 hours around it (12 h back, 12 h ahead, as far as prices are known), so midnight does not
// split a cheap night in two.
export function plan(hours, s) {
  const H = 3600000;
  return hours.map(h => {
    const win = hours.filter(x => Math.abs(x.t - h.t) < 12 * H);
    const ps = win.map(x => x.p).sort((a, b) => a - b);
    const n = ps.length, below = ps.filter(p => p < h.p).length, above = ps.filter(p => p > h.p).length;
    let kind = "normal";
    if (ps.at(-1) - ps[0] >= s.minSpread) {
      if (below < s.cheapHours * n / 24) kind = "cheap";
      else if (above < s.dearHours * n / 24) kind = "dear";
    }
    const raw = kind === "cheap" ? s.base + s.boost : kind === "dear" ? s.base - s.drop : s.base;
    return { ...h, kind, setpoint: clamp(raw, s) };
  });
}

const clamp = (v, s) => Math.round(Math.min(s.max, Math.max(s.min, v)) * 2) / 2; // MELCloud uses 0.5 °C steps

// ---------- MELCloud ----------

const headers = key => ({
  "Accept": "application/json",
  "Content-Type": "application/json",
  "X-MitsContextKey": key,
  "Cookie": "policyaccepted=true",
});

async function call(path, { key, body } = {}) {
  const r = await fetch(BASE_URL + path, {
    method: body ? "POST" : "GET",
    headers: key ? headers(key) : { "Content-Type": "application/json", "Accept": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`MELCloud ${path.split("?")[0]} answered ${r.status}`);
  return r.json();
}

async function login() {
  const Email = env("MELCLOUD_EMAIL", ""), Password = env("MELCLOUD_PASSWORD", "");
  if (!Email || !Password) throw new Error("MELCLOUD_EMAIL / MELCLOUD_PASSWORD secrets are not set");
  const d = await call("/Login/ClientLogin", { body: { Email, Password, Language: 0, AppVersion: "1.32.1.0", Persist: false, CaptchaResponse: null } });
  const key = d?.LoginData?.ContextKey;
  if (!key) throw new Error("MELCloud login refused (error code " + (d?.ErrorId ?? "?") + ")");
  return key;
}

async function devices(key) {
  const list = [];
  for (const b of await call("/User/ListDevices", { key })) {
    const st = b.Structure;
    list.push(...st.Devices);
    for (const a of st.Areas) list.push(...a.Devices);
    for (const f of st.Floors) { list.push(...f.Devices); for (const a of f.Areas) list.push(...a.Devices); }
  }
  const seen = new Set();
  return list.filter(d => !seen.has(d.DeviceID) && seen.add(d.DeviceID));
}

const TYPES = { 0: "air-to-air (Ata)", 1: "air-to-water (Atw, e.g. Ecodan)", 3: "ventilation (Erv)" };
const ZONE_MODES = { 0: "heat to room thermostat", 1: "heat to fixed flow temperature", 2: "heat by weather curve", 3: "cool to room thermostat", 4: "cool to fixed flow temperature" };

async function getState(key, dev) {
  return call(`/Device/Get?id=${dev.DeviceID}&buildingID=${dev.BuildingID}`, { key });
}

function describe(dev, st, i) {
  const z = n => ({
    exists: n === 1 || !!dev.Device?.HasZone2,
    mode: ZONE_MODES[st[`OperationModeZone${n}`]] ?? st[`OperationModeZone${n}`],
    room: st[`RoomTemperatureZone${n}`],
    roomSetpoint: st[`SetTemperatureZone${n}`],
    flowSetpoint: st[`SetHeatFlowTemperatureZone${n}`],
    idle: st[`IdleZone${n}`],
  });
  const out = {
    index: i,
    type: TYPES[dev.Device?.DeviceType ?? st.DeviceType] ?? `unknown (${dev.Device?.DeviceType})`,
    power: st.Power, offline: st.Offline,
    outdoor: st.OutdoorTemperature,
  };
  if ((dev.Device?.DeviceType ?? st.DeviceType) === 1) {
    Object.assign(out, { tank: st.TankWaterTemperature, tankSetpoint: st.SetTankWaterTemperature, zone1: z(1) });
    if (dev.Device?.HasZone2) out.zone2 = z(2);
    out.setpointRange = { min: dev.Device?.MinSetTemperature, max: dev.Device?.MaxSetTemperature };
  } else {
    Object.assign(out, { room: st.RoomTemperature, setpoint: st.SetTemperature, mode: st.OperationMode });
  }
  return out;
}

async function setZoneTemp(key, dev, st, zone, value) {
  const flag = zone === 1 ? 0x200000080 : 0x800000200;
  const body = { ...st, [`SetTemperatureZone${zone}`]: value, EffectiveFlags: flag, HasPendingCommand: true };
  const r = await call("/Device/SetAtw", { key, body });
  return r?.[`SetTemperatureZone${zone}`];
}

// ---------- commands ----------

async function main() {
  const cmd = process.argv[2] ?? "plan";
  const s = settings();

  if (cmd === "plan") {
    const p = plan(hourly(await loadPrices()), s);
    for (const h of p) console.log(h.day, h.hour, (h.p * 100).toFixed(2).padStart(6), "c/kWh", h.kind.padEnd(6), h.setpoint + " °C");
    return;
  }

  if (cmd === "run" && !(env("MELCLOUD_EMAIL", "") && env("MELCLOUD_PASSWORD", ""))) {
    console.log("MELCloud secrets are not set yet; nothing to do.");
    return;
  }
  const key = await login();
  const devs = await devices(key);
  if (!devs.length) throw new Error("no devices on this MELCloud account");

  if (cmd === "check") {
    console.log(`Found ${devs.length} device(s). Nothing was changed.`);
    for (let i = 0; i < devs.length; i++) console.log(JSON.stringify(describe(devs[i], await getState(key, devs[i]), i), null, 2));
    return;
  }

  const dev = devs[s.deviceIndex];
  if (!dev) throw new Error(`no device at DEVICE_INDEX ${s.deviceIndex}`);
  if (dev.Device?.DeviceType !== 1) throw new Error("this device is not an air-to-water heat pump; control is only built for those");
  const st = await getState(key, dev);
  if (st.Offline) { console.log("Heat pump is offline; leaving it alone."); return; }
  const zmode = st[`OperationModeZone${s.zone}`];
  if (zmode !== 0) { console.log(`Zone ${s.zone} runs in "${ZONE_MODES[zmode] ?? zmode}" mode; this script only adjusts the room thermostat mode. Leaving it alone.`); return; }
  const current = st[`SetTemperatureZone${s.zone}`];

  let target;
  if (cmd === "reset") target = clamp(s.base, s);
  else if (cmd === "run") {
    const now = Date.now();
    const p = plan(hourly(await loadPrices()), s);
    const h = p.find(x => x.t <= now && now < x.t + 3600000);
    if (!h) { console.log("No price for this hour; going back to the normal setpoint."); target = clamp(s.base, s); }
    else {
      console.log(`Now ${h.hour}: ${(h.p * 100).toFixed(2)} c/kWh, ${h.kind} hour.`);
      target = h.setpoint;
    }
    // If someone has changed the setpoint by hand, respect it until it is back on one of ours.
    const ours = new Set([s.base, s.base + s.boost, s.base - s.drop].map(v => clamp(v, s)));
    if (!ours.has(current)) { console.log(`Setpoint is ${current} °C, which this script never sets: treating it as a manual change and leaving it.`); return; }
  } else throw new Error("unknown command " + cmd);

  console.log(`Room now ${st[`RoomTemperatureZone${s.zone}`]} °C, setpoint ${current} °C, wanted ${target} °C.`);
  if (current === target) { console.log("Already right; nothing to send."); return; }
  if (!s.control) { console.log(`DRY RUN (HEAT_CONTROL is not "on"): would set zone ${s.zone} to ${target} °C.`); return; }
  const got = await setZoneTemp(key, dev, st, s.zone, target);
  console.log(`Set zone ${s.zone} to ${target} °C (MELCloud reports ${got} °C).`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(e => { console.log("Error:", e.message); process.exitCode = 1; });
}
