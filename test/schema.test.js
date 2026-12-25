"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const schema = JSON.parse(fs.readFileSync(path.join(root, "config.schema.json"), "utf8"));
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

test("manifest declares a native plugin with the MQTT dependency and test action", () => {
  assert.equal(manifest.name, "doimus-silla-prism");
  assert.equal(manifest.doimus.type, "native");
  assert.equal(manifest.doimus.test_action, "testConfig");
  assert.match(manifest.version, /^\d+\.\d+\.\d+/);
  assert.ok(manifest.dependencies && manifest.dependencies.mqtt);
});

test("config schema requires the broker URL and hides the MQTT password", () => {
  const schemaBlock = schema.schema;
  assert.deepEqual(schemaBlock.required, ["brokerUrl"]);
  assert.equal(schemaBlock.properties.brokerUrl.type, "string");
  assert.equal(schemaBlock.properties.password.format, "password");
  const base = schemaBlock.properties.baseTopic;
  assert.equal(base.type, "string");
  assert.equal(base.default, "prism");
  assert.equal(base.advanced, true);
});
