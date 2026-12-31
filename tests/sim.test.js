"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const CFG = require("../src/config.js");
const { createSim } = require("../src/sim/sim.js");

function run(sim, seconds) {
  const n = Math.round(seconds / CFG.DT);
  for (let i = 0; i < n; i++) sim.step();
  return sim.state;
}

const BIG = { minX: 0, maxX: 1000, minY: CFG.SKID_DROP, maxY: 2000 };

test("hover trim: rotor at OMEGA_HOVER balances weight with zero velocity", () => {
  const sim = createSim({ auto: false, governor: true, omega: CFG.OMEGA_HOVER, u: 1, theta: 0, x: 5, y: 2, bounds: BIG });
  run(sim, 2);
  assert.ok(Math.abs(sim.state.vy) < 1e-9, `vy drifted: ${sim.state.vy}`);
  assert.ok(Math.abs(sim.state.y - 2) < 1e-9, `y drifted: ${sim.state.y}`);
  const weight = CFG.MASS * CFG.GRAVITY;
  assert.ok(Math.abs(sim.state.thrust - weight) < 1e-6, "thrust should equal weight at hover");
});

test("thrust is quadratic in rotor speed", () => {
  const a = createSim({ auto: false, omega: 20, theta: 0, x: 5, y: 5, bounds: BIG });
  const b = createSim({ auto: false, omega: 40, theta: 0, x: 5, y: 5, bounds: BIG });
  a.step(); b.step();
  assert.ok(Math.abs(b.state.thrust / a.state.thrust - 4) < 1e-9);
});

test("autopilot takes off from the ground and converges to hover at the target", () => {
  const target = { x: 6, y: 3 };
  const sim = createSim({ bounds: { minX: 0.5, maxX: 12, minY: CFG.SKID_DROP, maxY: 8 }, target });
  assert.equal(sim.state.grounded || sim.state.y === CFG.SKID_DROP, true);
  run(sim, 6);
  assert.ok(sim.state.y > 1.5, `did not climb: y=${sim.state.y}`);
  assert.ok(sim.state.x > 2, `did not translate: x=${sim.state.x}`);
  run(sim, 24);
  const s = sim.state;
  assert.ok(Math.abs(s.y - target.y) < 0.15, `altitude ${s.y}`);
  assert.ok(Math.abs(s.x - target.x) < 0.2, `position ${s.x}`);
  assert.ok(Math.abs(s.vy) < 0.1, `vy ${s.vy}`);
  assert.ok(Math.abs(s.vx) < 0.15, `vx ${s.vx}`);
  assert.equal(s.grounded, false);
  assert.ok(Math.abs(s.theta) < 0.05, `tilt at hover ${s.theta}`);
});

test("tilt stays within MAX_TILT and terminal speed is ~12 m/s at cruise power", () => {
  const sim = createSim({
    auto: false,
    governor: true,
    omega: CFG.OMEGA_HOVER,
    u: 1,
    theta: -CFG.MAX_TILT,
    x: 0,
    y: 1000,
    bounds: BIG,
  });
  run(sim, 20);
  const s = sim.state;
  assert.ok(Math.abs(s.theta) <= CFG.MAX_TILT + 1e-9);
  assert.ok(s.vx > 11 && s.vx < 13.5, `terminal vx ${s.vx}`);
  // descending while tilted at cruise power (vertical thrust < weight)
  assert.ok(s.vy < 0, `expected descent, vy=${s.vy}`);
});

test("ground contact: a dropped craft settles on its skids without sinking", () => {
  const sim = createSim({ auto: false, omega: 0, u: 0, x: 5, y: 2, bounds: BIG });
  run(sim, 6);
  const s = sim.state;
  assert.ok(Math.abs(s.y - CFG.SKID_DROP) < 1e-9, `y ${s.y}`);
  assert.equal(s.vy, 0);
  assert.equal(s.grounded, true);
});

test("autopilot never exceeds tilt or rotor limits during aggressive maneuvering", () => {
  const sim = createSim({ bounds: { minX: 0.5, maxX: 10, minY: CFG.SKID_DROP, maxY: 8 }, target: { x: 9, y: 4 } });
  for (let i = 0; i < Math.round(12 / CFG.DT); i++) {
    sim.step();
    assert.ok(Math.abs(sim.state.thetaCmd) <= CFG.MAX_TILT + 1e-9);
    assert.ok(Math.abs(sim.state.theta) <= CFG.MAX_TILT + 1e-9);
    assert.ok(sim.state.omega <= CFG.OMEGA_MAX + 1e-9);
    assert.ok(sim.state.omega >= 0);
  }
});

test("simulation is deterministic", () => {
  const a = createSim({ target: { x: 7, y: 3 }, bounds: { minX: 0.5, maxX: 10, minY: CFG.SKID_DROP, maxY: 8 } });
  const b = createSim({ target: { x: 7, y: 3 }, bounds: { minX: 0.5, maxX: 10, minY: CFG.SKID_DROP, maxY: 8 } });
  run(a, 8);
  run(b, 8);
  assert.deepEqual(a.state, b.state);
});
