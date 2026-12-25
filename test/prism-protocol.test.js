"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { parsePrismMessage } = require("../prism-protocol");

function parse(topic, payload) {
  return parsePrismMessage("prism", topic, payload);
}

test("parses port state into connector status and derived flags", () => {
  const charging = parse("prism/1/state", "3");
  assert.equal(charging.patch.connector_status, "charging");
  assert.equal(charging.patch.charging, true);
  assert.equal(charging.patch.on, true);
  assert.equal(charging.patch.outlet_in_use, true);

  const waiting = parse("prism/1/state", "2");
  assert.equal(waiting.patch.connector_status, "waiting_for_ev");
  assert.equal(waiting.patch.on, true);

  const paused = parse("prism/1/state", "4");
  assert.equal(paused.patch.connector_status, "paused");
  assert.equal(paused.patch.on, false);
  assert.equal(paused.patch.outlet_in_use, true);

  const idle = parse("prism/1/state", "1");
  assert.equal(idle.patch.connector_status, "idle");
  assert.equal(idle.patch.on, false);
  assert.equal(idle.patch.outlet_in_use, false);
});

test("parses port measurement and energy topics", () => {
  assert.deepEqual(parse("prism/1/mode", "1"), { patch: { charge_mode: 1 } });
  assert.deepEqual(parse("prism/1/volt", "230.56"), { patch: { voltage: 230.6 } });
  assert.deepEqual(parse("prism/1/w", "3700.45"), { patch: { power: 3700.5 } });
  assert.deepEqual(parse("prism/1/amp", "15999"), { patch: { current: 16 } });
  assert.deepEqual(parse("prism/1/user_amp", "16"), { patch: { max_current: 16 } });
  assert.deepEqual(parse("prism/1/session_time", "120"), { patch: { session_time_s: 120 } });
  assert.deepEqual(parse("prism/1/wh", "1234.5"), { patch: { session_energy_wh: 1234.5 } });
  assert.deepEqual(parse("prism/1/wh_total", "5424260"), {
    patch: { lifetime_energy_kwh: 5424.26 },
  });
  assert.deepEqual(parse("prism/1/error", "5"), {
    patch: { error_code: 5, error: true },
  });
  assert.deepEqual(parse("prism/1/error", "0"), {
    patch: { error_code: 0, error: false },
  });
});

test("parses energy_data, core temperature, hello and command results", () => {
  assert.deepEqual(parse("prism/energy_data/power_grid", "-500.5"), {
    patch: { grid_power: -500.5 },
  });
  assert.deepEqual(parse("prism/energy_data/power_solar", "1200"), {
    patch: { solar_power: 1200 },
  });
  assert.deepEqual(parse("prism/energy_data/power_house", "800"), {
    patch: { house_power: 800 },
  });
  assert.deepEqual(parse("prism/0/info/temperature/core", "42.5"), {
    patch: { temperature: 42.5 },
  });
  assert.deepEqual(parse("prism/hello", "Silla-Prism 4.4.4 (mqtt:user_v1) (serial A00006)"), {
    patch: { firmware_version: "4.4.4" },
  });
  assert.deepEqual(parse("prism/hello", "Prism-A00006 3.2.77 (evsemd v1.1.1)"), {
    patch: { firmware_version: "3.2.77" },
  });
  assert.deepEqual(parse("prism/commandresult/set_mode/error", "mode not allowed"), {
    command_result: { command: "set_mode", result: "error", message: "mode not allowed" },
  });
});

test("ignores unrelated topics, port 2, input events and malformed payloads", () => {
  assert.equal(parse("other/1/state", "3"), null);
  assert.equal(parse("prism/2/state", "3"), null);
  assert.equal(parse("prism/1/input/touch", "1,1,3"), null);
  assert.equal(parse("prism/1/volt", "not-a-number"), null);
  assert.equal(parse("prism/1/state", "99"), null);
  assert.equal(parse("prism/1/unknown", "1"), null);
  assert.equal(parse("prism/hello", ""), null);
});
