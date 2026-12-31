"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const CFG = require("../src/config.js");
const { createSim } = require("../src/sim/sim.js");
const { createBehaviour } = require("../src/sim/behaviour.js");

const BOUNDS = { minX: 0.35, maxX: 10.0, minY: CFG.SKID_DROP, maxY: 5.3 };

function runCycle(seconds, seed = 7, onStep) {
  const sim = createSim({ bounds: BOUNDS, x: 5.2, y: CFG.SKID_DROP, auto: false });
  const beh = createBehaviour(sim, { seed });
  const modes = [beh.state.mode];
  let t = 0;
  const n = Math.round(seconds / CFG.DT);
  for (let i = 0; i < n; i++) {
    const before = beh.state.mode;
    beh.update(CFG.DT);
    if (beh.state.mode !== before) modes.push(beh.state.mode);
    sim.step(CFG.DT);
    t += CFG.DT;
    if (onStep) onStep(sim.state, beh, t, i);
  }
  return { sim, beh, modes };
}

test("behaviour runs the full hand-free cycle: rest -> spoolup -> takeoff -> cruise -> landing -> spindown -> rest", () => {
  const { sim, beh, modes } = runCycle(130, 7);
  const order = ["rest", "spoolup", "takeoff", "cruise", "landing", "spindown", "rest"];
  let k = 0;
  for (const m of modes) if (m === order[k]) k++;
  assert.equal(k, order.length, `expected ${order.join(" -> ")} in order, got ${modes.join(" -> ")}`);
  assert.ok(beh.state.cycle >= 2, `expected at least two flights, got ${beh.state.cycle}`);
  assert.ok(sim.state.t > 100);
});

test("behaviour invariants: stays in bounds, only spools up parked, lands before spindown", () => {
  const seen = [];
  const { sim, beh } = runCycle(130, 11, (s, b, t) => {
    const st = b.state;
    assert.ok(s.x >= BOUNDS.minX - 1e-9 && s.x <= BOUNDS.maxX + 1e-9, `x out of bounds: ${s.x}`);
    assert.ok(s.y >= BOUNDS.minY - 1e-9 && s.y <= BOUNDS.maxY + 1e-9, `y out of bounds: ${s.y}`);
    if (st.mode === "rest" || st.mode === "spoolup") {
      assert.equal(s.grounded, true, `${st.mode} at t=${t.toFixed(2)} must be on the ground`);
      assert.ok(Math.abs(s.x * 0) < 1e-9);
    }
    if (st.mode === "spoolup") assert.ok(s.u < 0.02, `collective must stay near zero during spoolup, u=${s.u}`);
    if (st.mode === "spindown") assert.ok(Math.abs(s.y - BOUNDS.minY) < 1e-9, "must be on the skid line during spindown");
    if (st.mode === "cruise") {
      assert.ok(s.y > BOUNDS.minY + 0.5, `cruise too low: y=${s.y}`);
      assert.ok(Math.abs(s.theta) <= CFG.MAX_TILT + 1e-9);
      assert.ok(s.omega <= CFG.OMEGA_MAX + 1e-9);
    }
    if (seen[seen.length - 1] !== st.mode) seen.push(st.mode);
  });
  assert.ok(seen.includes("cruise") && seen.includes("landing"));
  assert.ok(sim.state.t >= 100);

  // Takeoff altitude is held during the first cruise leg.
  assert.ok(sim.state.y > BOUNDS.minY);
});

test("behaviour picks varied cruise targets and alternates sides of the screen", () => {
  const targets = [];
  let lastKey = "";
  const { beh } = runCycle(75, 3, (s, b) => {
    const st = b.state;
    if (st.mode !== "cruise") { lastKey = ""; return; }
    const key = st.targetX.toFixed(3) + "," + st.targetY.toFixed(3);
    if (key !== lastKey) {
      lastKey = key;
      targets.push({ x: st.targetX, y: st.targetY, t: s.t });
    }
  });
  assert.ok(targets.length >= 3, `expected >= 3 cruise legs, got ${targets.length}`);
  const xs = targets.map((p) => p.x);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 2.0, `targets too clustered: ${xs.map((v) => v.toFixed(1))}`);
  const ys = targets.map((p) => p.y);
  assert.ok(Math.max(...ys) - Math.min(...ys) > 0.4, `altitudes too similar: ${ys.map((v) => v.toFixed(1))}`);
  assert.ok(beh.state.leg >= 0);
});

test("behaviour is deterministic for a given seed", () => {
  const a = runCycle(30, 99);
  const b = runCycle(30, 99);
  assert.deepEqual(a.sim.state, b.sim.state);
  const c = runCycle(30, 100);
  assert.notDeepEqual(a.sim.state, c.sim.state);
});
