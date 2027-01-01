const test = require("node:test");
const assert = require("node:assert/strict");
const { hourly, geminiHourly, scenarios } = require("../scripts/costs");
test("spending examples are calculated right", () => {
  const regular = hourly(scenarios[1]);
  assert.equal(regular.realtime.toFixed(2), "1.33");
  assert.equal(regular.gateway.toFixed(2), "0.92");
  assert.equal(regular.router.toFixed(2), "0.55");
  assert.equal(regular.deepseek.toFixed(2), "0.02");
  assert.equal(geminiHourly(scenarios[1]).toFixed(2), "0.63");
  assert.equal(geminiHourly(scenarios[1], 120).toFixed(2), "3.08");
  assert.equal(hourly(scenarios[1], 0).realtime.toFixed(2), "2.55");
});
