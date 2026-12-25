"use strict";

// Prism MQTT topic suffixes for single-cable Prism port 1 (the protocol sends
// `amp` in milliamps for firmware compatibility; everything else is SI units).
const PORT_STATES = { 1: "idle", 2: "waiting_for_ev", 3: "charging", 4: "paused" };
const ENERGY_FIELDS = {
  power_grid: "grid_power",
  power_solar: "solar_power",
  power_house: "house_power",
};

function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toInt(value) {
  const n = toNumber(value);
  return n === null ? null : Math.round(n);
}

function round(value, places = 1) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

const MAPPERS = {
  volt: (n) => ({ voltage: round(Math.max(0, n), 1) }),
  w: (n) => ({ power: round(Math.max(0, n), 1) }),
  amp: (n) => ({ current: round(Math.max(0, n / 1000), 1) }),
  user_amp: (n) => ({ max_current: Math.max(0, Math.min(32, Math.round(n))) }),
  session_time: (n) => ({ session_time_s: Math.max(0, Math.round(n)) }),
  wh: (n) => ({ session_energy_wh: round(Math.max(0, n), 1) }),
  wh_total: (n) => ({ lifetime_energy_kwh: round(Math.max(0, n) / 1000, 2) }),
  error: (n) => ({ error_code: Math.round(n), error: n !== 0 }),
};

function parseHello(payload) {
  const tokens = String(payload || "").trim().split(/\s+/);
  if (tokens.length < 2 || tokens[1].startsWith("(")) return {};
  return { firmware_version: tokens[1] };
}

function parsePrismMessage(baseTopic, topic, payload) {
  const prefix = `${baseTopic}/`;
  if (typeof topic !== "string" || !topic.startsWith(prefix)) return null;
  const segments = topic.slice(prefix.length).split("/");
  const text = String(payload == null ? "" : payload).trim();

  if (segments.length === 1 && segments[0] === "hello") {
    const patch = parseHello(text);
    return Object.keys(patch).length ? { patch } : null;
  }
  if (segments.length === 2 && segments[0] === "energy_data") {
    const key = ENERGY_FIELDS[segments[1]];
    const n = toNumber(text);
    if (!key || n === null) return null;
    return { patch: { [key]: round(n, 1) } };
  }
  if (segments.length === 3 && segments[0] === "commandresult") {
    return {
      command_result: { command: segments[1], result: segments[2], message: text },
    };
  }
  if (!/^\d+$/.test(segments[0])) return null;
  const port = Number(segments[0]);
  const rest = segments.slice(1);

  if (port === 0) {
    if (rest.length === 3 && rest[0] === "info" && rest[1] === "temperature" && rest[2] === "core") {
      const n = toNumber(text);
      return n === null ? null : { patch: { temperature: round(n, 1) } };
    }
    return null;
  }
  if (port !== 1) return null; // single-cable Prism: only port 1
  if (rest.length !== 1) return null;
  const field = rest[0];

  if (field === "state") {
    const code = toInt(text);
    const status = PORT_STATES[code];
    if (!status) return null;
    return {
      patch: {
        connector_status: status,
        charging: code === 3,
        on: code === 2 || code === 3,
        outlet_in_use: code === 2 || code === 3 || code === 4,
      },
    };
  }
  if (field === "mode") {
    const mode = toInt(text);
    return mode === null ? null : { patch: { charge_mode: mode } };
  }

  const mapper = MAPPERS[field];
  if (!mapper) return null;
  const n = toNumber(text);
  if (n === null) return null;
  return { patch: mapper(n) };
}

module.exports = {
  parsePrismMessage,
};
