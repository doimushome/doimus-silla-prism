"use strict";

const { parsePrismMessage } = require("./prism-protocol");

// doimus-silla-prism — local integration for the Silla Prism EV charger over
// its native MQTT protocol. Prism is an MQTT client of the user's broker; the
// plugin subscribes to <base>/# and publishes commands to <base>/1/command/*.

const MIN_CURRENT = 6;
const MAX_CURRENT = 32;

const CHARGE_MODE_OPTIONS = [
  { value: 1, label: "Solar" },
  { value: 2, label: "Normal" },
  { value: 3, label: "Paused" },
];

const CAPABILITIES = [
  "on", "online", "outlet_in_use", "connector_status", "charging", "error",
  "error_code", "power", "current", "voltage", "session_energy_wh",
  "session_time_s", "lifetime_energy_kwh", "max_current", "min_current",
  "max_current_limit", "charge_mode", "grid_power", "solar_power",
  "house_power", "temperature", "firmware_version",
];

const UI_DESCRIPTOR = {
  sections: [
    {
      title: "EV Charger",
      rows: [
        { type: "toggle", key: "on", label: "Charging" },
        {
          type: "stepper",
          key: "max_current",
          label: "Max current",
          min_key: "min_current",
          max_key: "max_current_limit",
          step: 1,
          unit: "A",
        },
        {
          type: "segment",
          key: "charge_mode",
          label: "Charging mode",
          options: CHARGE_MODE_OPTIONS,
        },
        { type: "value", key: "connector_status", label: "Status" },
        { type: "value", key: "power", label: "Power", unit: "W" },
        { type: "value", key: "session_energy_wh", label: "Session energy", unit: "Wh" },
        { type: "value", key: "session_time_s", label: "Session time", unit: "s" },
        { type: "value", key: "current", label: "Current", unit: "A" },
        { type: "value", key: "voltage", label: "Voltage", unit: "V" },
        { type: "value", key: "lifetime_energy_kwh", label: "Lifetime energy", unit: "kWh" },
        { type: "value", key: "grid_power", label: "Grid power", unit: "W" },
        { type: "value", key: "solar_power", label: "Solar power", unit: "W" },
        { type: "value", key: "house_power", label: "House power", unit: "W" },
        { type: "value", key: "temperature", label: "Temperature", unit: "°C" },
        { type: "value", key: "firmware_version", label: "Firmware" },
      ],
    },
  ],
};

let active = null;
let savedApi = null;
let disposeCommand = null;
let disposeAction = null;
let log = (level, message) => {};

// Lazy require: the MQTT client is only loaded when the plugin connects.
const defaultMqttConnect = (url, options) => require("mqtt").connect(url, options);
let mqttConnect = defaultMqttConnect;

function safeId(value) {
  return String(value == null ? "" : value).trim().replace(/[^A-Za-z0-9_-]/g, "-") || "prism";
}

function readConfig(raw) {
  const cfg = raw && typeof raw === "object" ? raw : {};
  let brokerUrl = String(cfg.brokerUrl || "").trim();
  if (brokerUrl && !/^mqtts?:\/\//i.test(brokerUrl)) brokerUrl = `mqtt://${brokerUrl}`;
  return {
    brokerUrl,
    username: String(cfg.username || "").trim(),
    password: String(cfg.password || ""),
    baseTopic: String(cfg.baseTopic || "").trim().replace(/\/+$/, "") || "prism",
    name: String(cfg.name || "").trim() || "Silla Prism",
  };
}

function emit(current, patch) {
  if (!current || current.stopped || !patch) return;
  if (!Object.keys(patch).length) return;
  try {
    current.api.updateDeviceState(current.deviceId, patch);
  } catch (_) {}
}

function publishCommand(current, name, payload) {
  return new Promise((resolve, reject) => {
    try {
      current.client.publish(
        `${current.cfg.baseTopic}/1/command/${name}`,
        String(payload),
        (err) => {
          if (err) reject(err);
          else resolve();
        },
      );
    } catch (err) {
      reject(err);
    }
  });
}

function handleMqttMessage(current, topic, payload) {
  const parsed = parsePrismMessage(current.cfg.baseTopic, topic, payload);
  if (!parsed) return;
  if (parsed.patch) {
    emit(current, parsed.patch);
    return;
  }
  if (parsed.command_result) {
    const result = parsed.command_result;
    if (result.result === "error") {
      log("warn", `Command ${result.command} failed${result.message ? `: ${result.message}` : ""}`);
    } else {
      log("debug", `Command ${result.command} succeeded`);
    }
  }
}

async function testConfig() {
  const cfg = readConfig(savedApi && typeof savedApi.getConfig === "function" ? savedApi.getConfig() : {});
  if (!cfg.brokerUrl) return { ok: false, message: "Enter the MQTT broker URL first." };
  return new Promise((resolve) => {
    let done = false;
    let client = null;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (client) {
        try {
          client.end(true);
        } catch (_) {}
      }
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ ok: false, message: `Could not reach the MQTT broker at ${cfg.brokerUrl}.` }),
      9000,
    );
    try {
      client = mqttConnect(cfg.brokerUrl, {
        username: cfg.username || undefined,
        password: cfg.password || undefined,
        reconnectPeriod: 0,
        connectTimeout: 8000,
      });
    } catch (err) {
      finish({ ok: false, message: `MQTT connection failed: ${err.message || err}` });
      return;
    }
    client.once("connect", () =>
      finish({ ok: true, message: `Connected — listening on ${cfg.baseTopic}/#.` }),
    );
    client.once("error", (err) =>
      finish({ ok: false, message: `MQTT connection failed: ${err.message || err}` }),
    );
  });
}

async function handleAction(action) {
  if (action === "testConfig") return testConfig();
  throw new Error(`unknown action: ${action}`);
}

async function handleCommand(deviceId, key, value) {
  const current = active;
  if (!current || current.stopped || !current.client) return;
  if (deviceId !== current.deviceId) return;

  try {
    if (key === "on") {
      await publishCommand(current, "set_mode", value ? 2 : 3);
    } else if (key === "charge_mode") {
      const mode = Number(value);
      if (!CHARGE_MODE_OPTIONS.some((option) => option.value === mode)) {
        throw new Error("Invalid charge mode");
      }
      await publishCommand(current, "set_mode", mode);
    } else if (key === "max_current") {
      if (value === null || value === undefined || value === "") {
        throw new Error("Invalid current value");
      }
      const requested = Math.round(Number(value));
      if (!Number.isFinite(requested)) throw new Error("Invalid current value");
      const capped = Math.max(MIN_CURRENT, Math.min(MAX_CURRENT, requested));
      await publishCommand(current, "set_current_user", capped);
      emit(current, { max_current: capped });
    } else {
      return;
    }
  } catch (err) {
    log("warn", `${key} failed: ${err.message || err}`);
    throw err;
  }
}

function start(config, api) {
  stop();
  savedApi = api;
  log = (level, message) => api.log(level, `[Silla Prism] ${message}`);
  disposeAction = api.onAction(handleAction);
  disposeCommand = api.onCommand(handleCommand);

  const cfg = readConfig(config);
  if (!cfg.brokerUrl) {
    log("error", "Enter the MQTT broker URL in the plugin settings.");
    return;
  }

  const deviceId = `silla-${safeId(cfg.baseTopic)}`;
  const initial = {
    on: false,
    online: false,
    outlet_in_use: false,
    connector_status: "unknown",
    charging: false,
    error: false,
    min_current: MIN_CURRENT,
    max_current_limit: MAX_CURRENT,
  };
  api.registerDevice({
    id: deviceId,
    name: cfg.name,
    type: "car_charger",
    capabilities: CAPABILITIES,
    state: initial,
    metadata: { icon: "car_charger", ui: UI_DESCRIPTOR },
  });

  const current = {
    api,
    cfg,
    deviceId,
    client: null,
    offlineLogged: false,
    stopped: false,
  };
  active = current;

  let client;
  try {
    client = mqttConnect(cfg.brokerUrl, {
      username: cfg.username || undefined,
      password: cfg.password || undefined,
      reconnectPeriod: 5000,
      connectTimeout: 10000,
    });
  } catch (err) {
    log("error", `MQTT connection failed: ${err.message || err}`);
    return;
  }
  current.client = client;

  client.on("connect", () => {
    if (current.stopped) return;
    current.offlineLogged = false;
    emit(current, { online: true });
    client.subscribe(`${cfg.baseTopic}/#`, (err) => {
      if (err) log("warn", `Subscribe failed: ${err.message || err}`);
      else log("info", `Connected to MQTT broker — listening on ${cfg.baseTopic}/#`);
    });
  });
  client.on("message", (topic, buf) => {
    if (current.stopped) return;
    const text = Buffer.isBuffer(buf) ? buf.toString("utf8") : String(buf == null ? "" : buf);
    handleMqttMessage(current, topic, text);
  });
  client.on("close", () => {
    if (current.stopped) return;
    emit(current, { online: false, connector_status: "offline" });
    if (!current.offlineLogged) {
      log("warn", "MQTT connection closed — reconnecting");
      current.offlineLogged = true;
    }
  });
  client.on("error", (err) => {
    if (current.stopped) return;
    const message = `MQTT error: ${err && err.message ? err.message : err}`;
    if (!current.offlineLogged) {
      log("warn", message);
      current.offlineLogged = true;
    } else {
      log("debug", message);
    }
  });
}

function setConfig(config) {
  const api = savedApi;
  if (!api) return;
  stop();
  start(config, api);
}

function stop() {
  if (active) {
    active.stopped = true;
    if (active.client && typeof active.client.end === "function") {
      try {
        active.client.end(true);
      } catch (_) {}
    }
    active = null;
  }
  if (disposeCommand) {
    try {
      disposeCommand();
    } catch (_) {}
    disposeCommand = null;
  }
  if (disposeAction) {
    try {
      disposeAction();
    } catch (_) {}
    disposeAction = null;
  }
  savedApi = null;
  log = () => {};
}

// Test seam: swap the MQTT connector. Never called by the hub.
function __setMqttConnect(fn) {
  mqttConnect = fn || defaultMqttConnect;
}

module.exports = {
  start,
  setConfig,
  stop,
  __setMqttConnect,
};
