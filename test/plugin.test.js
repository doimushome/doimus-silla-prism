"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

const plugin = require("../index");

class FakeMqtt extends EventEmitter {
  constructor() {
    super();
    this.subscribed = [];
    this.published = [];
    this.ended = false;
    this.publishError = null;
  }
  subscribe(topic, cb) {
    this.subscribed.push(topic);
    if (cb) cb(null);
  }
  publish(topic, payload, cb) {
    this.published.push([topic, payload]);
    if (cb) cb(this.publishError);
  }
  end() {
    this.ended = true;
  }
}

function makeFakeApi() {
  return {
    registered: [],
    updates: [],
    logs: [],
    config: {},
    log(level, msg) {
      this.logs.push({ level, msg });
    },
    registerDevice(device) {
      this.registered.push(device);
    },
    updateDeviceState(deviceId, state) {
      this.updates.push({ deviceId, state });
    },
    getConfig() {
      return this.config;
    },
    onCommand(handler) {
      this.commandHandler = handler;
      return () => {
        if (this.commandHandler === handler) this.commandHandler = null;
      };
    },
    onAction(handler) {
      this.actionHandler = handler;
      return () => {
        if (this.actionHandler === handler) this.actionHandler = null;
      };
    },
  };
}

const CONFIG = {
  brokerUrl: "mqtt://192.168.1.10:1883",
  username: "mqtt",
  password: "secret",
  baseTopic: "prism",
  name: "My Prism",
};

function setup(config = CONFIG, fake = new FakeMqtt()) {
  const api = makeFakeApi();
  api.config = config;
  plugin.__setMqttConnect(() => fake);
  plugin.start(config, api);
  return { api, fake };
}

test.afterEach(() => {
  plugin.stop();
  plugin.__setMqttConnect(null);
});

test("registers a car_charger device and subscribes on connect", () => {
  const { api, fake } = setup();

  assert.equal(api.registered.length, 1);
  const device = api.registered[0];
  assert.equal(device.id, "silla-prism");
  assert.equal(device.name, "My Prism");
  assert.equal(device.type, "car_charger");
  for (const key of ["on", "max_current", "charge_mode", "connector_status", "power", "session_energy_wh"]) {
    assert.ok(device.capabilities.includes(key), `capability ${key}`);
  }
  assert.equal(device.state.online, false);
  assert.equal(device.state.connector_status, "unknown");

  const rows = device.metadata.ui.sections[0].rows;
  assert.equal(rows.find((row) => row.key === "on").type, "toggle");
  const stepper = rows.find((row) => row.key === "max_current");
  assert.equal(stepper.type, "stepper");
  assert.equal(stepper.min_key, "min_current");
  assert.equal(stepper.max_key, "max_current_limit");
  const segment = rows.find((row) => row.key === "charge_mode");
  assert.equal(segment.type, "segment");
  assert.deepEqual(segment.options.map((o) => o.value), [1, 2, 3]);

  fake.emit("connect");
  assert.deepEqual(fake.subscribed, ["prism/#"]);
  assert.ok(api.updates.some((u) => u.state.online === true));
});

test("maps incoming MQTT messages onto device state updates", () => {
  const { api, fake } = setup();
  fake.emit("connect");

  const send = (topic, payload) => fake.emit("message", topic, Buffer.from(String(payload)));
  send("prism/1/state", "3");
  send("prism/1/w", "3500.5");
  send("prism/1/amp", "16000");
  send("prism/1/volt", "230");
  send("prism/1/user_amp", "16");
  send("prism/1/wh", "1200");
  send("prism/1/wh_total", "5424260");
  send("prism/1/session_time", "120");
  send("prism/1/mode", "1");
  send("prism/1/error", "5");
  send("prism/energy_data/power_grid", "-500");
  send("prism/0/info/temperature/core", "40.5");
  send("prism/hello", "Silla-Prism 4.4.4 (mqtt:user_v1) (serial A00006)");

  const merged = {};
  for (const update of api.updates) Object.assign(merged, update.state);
  assert.equal(merged.connector_status, "charging");
  assert.equal(merged.on, true);
  assert.equal(merged.charging, true);
  assert.equal(merged.outlet_in_use, true);
  assert.equal(merged.power, 3500.5);
  assert.equal(merged.current, 16);
  assert.equal(merged.voltage, 230);
  assert.equal(merged.max_current, 16);
  assert.equal(merged.session_energy_wh, 1200);
  assert.equal(merged.lifetime_energy_kwh, 5424.26);
  assert.equal(merged.session_time_s, 120);
  assert.equal(merged.charge_mode, 1);
  assert.equal(merged.error, true);
  assert.equal(merged.error_code, 5);
  assert.equal(merged.grid_power, -500);
  assert.equal(merged.temperature, 40.5);
  assert.equal(merged.firmware_version, "4.4.4");
});

test("maps app commands onto set_mode and set_current_user", async () => {
  const { api, fake } = setup();
  const deviceId = api.registered[0].id;

  await api.commandHandler(deviceId, "on", true);
  await api.commandHandler(deviceId, "on", false);
  await api.commandHandler(deviceId, "charge_mode", 1);
  await api.commandHandler(deviceId, "max_current", 50);
  await api.commandHandler(deviceId, "max_current", 2);
  await api.commandHandler(deviceId, "max_current", 10);
  await api.commandHandler(deviceId, "unknown_key", 1);
  await api.commandHandler("other-device", "on", true);

  assert.deepEqual(fake.published, [
    ["prism/1/command/set_mode", "2"],
    ["prism/1/command/set_mode", "3"],
    ["prism/1/command/set_mode", "1"],
    ["prism/1/command/set_current_user", "32"],
    ["prism/1/command/set_current_user", "6"],
    ["prism/1/command/set_current_user", "10"],
  ]);
  assert.ok(api.updates.some((entry) => entry.state.max_current === 32));
  assert.ok(api.updates.some((entry) => entry.state.max_current === 10));
  await assert.rejects(() => api.commandHandler(deviceId, "charge_mode", 9), /Invalid charge mode/);
});

test("command publish failure is logged and rethrown", async () => {
  const { api, fake } = setup();
  fake.publishError = new Error("not connected");

  await assert.rejects(
    () => api.commandHandler(api.registered[0].id, "on", true),
    /not connected/,
  );
  assert.ok(api.logs.some((entry) => entry.level === "warn" && /failed/.test(entry.msg)));
});

test("marks the device offline on disconnect and recovers on reconnect", () => {
  const { api, fake } = setup();
  fake.emit("connect");
  fake.emit("close");
  assert.equal(api.updates.at(-1).state.online, false);
  assert.equal(api.updates.at(-1).state.connector_status, "offline");
  assert.equal(api.logs.filter((entry) => entry.level === "warn").length, 1);

  fake.emit("close");
  fake.emit("error", new Error("socket hang up"));
  assert.equal(api.logs.filter((entry) => entry.level === "warn").length, 1);
  assert.ok(api.logs.some((entry) => entry.level === "debug" && /MQTT error/.test(entry.msg)));

  fake.emit("connect");
  assert.equal(api.updates.at(-1).state.online, true);
});

test("logs command results from the charging station", () => {
  const { api, fake } = setup();
  const send = (topic, payload) => fake.emit("message", topic, Buffer.from(String(payload)));
  send("prism/commandresult/set_mode/error", "mode not allowed");
  send("prism/commandresult/set_mode/success", "");
  assert.ok(api.logs.some((e) => e.level === "warn" && /set_mode failed: mode not allowed/.test(e.msg)));
  assert.ok(api.logs.some((e) => e.level === "debug" && /set_mode succeeded/.test(e.msg)));
});

test("setConfig tears down the old client and starts with the new topic", async () => {
  const first = new FakeMqtt();
  const second = new FakeMqtt();
  const api = makeFakeApi();
  const config = { ...CONFIG, baseTopic: "prism" };
  api.config = config;
  let current = first;
  plugin.__setMqttConnect(() => current);

  plugin.start(config, api);
  current = second;
  await plugin.setConfig({ ...CONFIG, baseTopic: "prism2" });

  assert.equal(first.ended, true);
  assert.equal(api.registered.length, 2);
  assert.equal(api.registered[0].id, "silla-prism");
  assert.equal(api.registered[1].id, "silla-prism2");
});

test("testConfig checks the broker connection", async () => {
  const api = makeFakeApi();
  api.config = CONFIG;
  plugin.__setMqttConnect(() => new FakeMqtt());
  plugin.start(api.config, api);

  const okClient = new FakeMqtt();
  plugin.__setMqttConnect(() => {
    setImmediate(() => okClient.emit("connect"));
    return okClient;
  });
  const ok = await api.actionHandler("testConfig");
  assert.equal(ok.ok, true);
  assert.match(ok.message, /listening on prism\/#/);
  assert.equal(okClient.ended, true);

  plugin.__setMqttConnect(() => {
    const failed = new FakeMqtt();
    setImmediate(() => failed.emit("error", new Error("ECONNREFUSED")));
    return failed;
  });
  const failed = await api.actionHandler("testConfig");
  assert.equal(failed.ok, false);
  assert.match(failed.message, /ECONNREFUSED/);

  plugin.stop();
  const apiMissing = makeFakeApi();
  apiMissing.config = {};
  plugin.__setMqttConnect(() => new FakeMqtt());
  plugin.start(apiMissing.config, apiMissing);
  const missing = await apiMissing.actionHandler("testConfig");
  assert.equal(missing.ok, false);
  assert.match(missing.message, /broker URL/);

  await assert.rejects(() => apiMissing.actionHandler("nope"), /unknown action/);
});

test("start without a broker URL logs an error and registers nothing", () => {
  let created = 0;
  plugin.__setMqttConnect(() => {
    created += 1;
    return new FakeMqtt();
  });
  const api = makeFakeApi();
  plugin.start({ baseTopic: "prism" }, api);
  assert.equal(created, 0);
  assert.equal(api.registered.length, 0);
  assert.ok(api.logs.some((entry) => entry.level === "error"));
});

test("stop is idempotent, ends the client and disposes handlers", () => {
  plugin.stop();
  const { api, fake } = setup();
  assert.ok(api.commandHandler);
  assert.ok(api.actionHandler);
  plugin.stop();
  assert.equal(fake.ended, true);
  assert.equal(api.commandHandler, null);
  assert.equal(api.actionHandler, null);
  plugin.stop();
});
