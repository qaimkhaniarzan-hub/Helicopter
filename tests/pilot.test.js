"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const CFG = require("../src/config.js");
const { createSim } = require("../src/sim/sim.js");
const { createBehaviour } = require("../src/sim/behaviour.js");

const BIG = { minX: 0, maxX: 1000, minY: CFG.SKID_DROP, maxY: 2000 };

function fly(sim, tilt, climb, seconds) {
  const n = Math.round(seconds / CFG.DT);
  for (let i = 0; i < n; i++) {
    sim.pilot(tilt, climb);
    sim.step();
  }
  return sim.state;
}

test("pilot neutral holds a hover with the governor on and autopilot off", () => {
  const sim = createSim({
    auto: false,
    governor: true,
    omega: CFG.OMEGA_HOVER,
    u: 1,
    theta: 0,
    x: 5,
    y: 3,
    bounds: BIG,
  });
  fly(sim, 0, 0, 2);
  const s = sim.state;
  assert.equal(s.auto, false);
  assert.ok(Math.abs(s.y - 3) < 0.01, `altitude drifted: ${s.y}`);
  assert.ok(Math.abs(s.vy) < 0.01, `vy drifted: ${s.vy}`);
  assert.ok(Math.abs(s.vx) < 0.01, `vx drifted: ${s.vx}`);
  assert.ok(Math.abs(s.omega - CFG.OMEGA_HOVER) < 1e-6);
});

test("pilot right banks the nose down, accelerates right and holds altitude", () => {
  const sim = createSim({
    auto: false,
    governor: true,
    omega: CFG.OMEGA_HOVER,
    u: 1,
    theta: 0,
    x: 5,
    y: 4,
    bounds: BIG,
  });
  fly(sim, 1, 0, 1.5);
  const s = sim.state;
  const maxPilotTilt = CFG.MAX_TILT * CFG.PILOT.tiltScale;
  assert.ok(s.theta < -0.2, `expected nose-down tilt, got ${s.theta}`);
  assert.ok(Math.abs(s.theta) <= maxPilotTilt + 1e-6, "pilot tilt exceeded its limit");
  assert.ok(s.vx > 2, `did not accelerate right: vx=${s.vx}`);
  assert.ok(s.x > 6, `did not move right: x=${s.x}`);
  // Bank-compensated collective: the bank alone should not lose altitude
  // (only a few cm from the collective lagging the attitude during the roll-in).
  assert.ok(Math.abs(s.y - 4) < 0.12, `altitude changed in a bank: y=${s.y}`);

  // Left press mirrors the motion.
  const left = createSim({
    auto: false,
    governor: true,
    omega: CFG.OMEGA_HOVER,
    u: 1,
    theta: 0,
    x: 5,
    y: 4,
    bounds: BIG,
  });
  fly(left, -1, 0, 1.5);
  assert.ok(left.state.theta > 0.2, `expected nose-up tilt, got ${left.state.theta}`);
  assert.ok(left.state.vx < -2, `did not accelerate left: vx=${left.state.vx}`);
  assert.ok(Math.abs(left.state.y - 4) < 0.12, `altitude changed in a left bank: y=${left.state.y}`);
});

test("pilot up climbs and down descends to the skids", () => {
  const sim = createSim({
    auto: false,
    governor: true,
    omega: CFG.OMEGA_HOVER,
    u: 1,
    theta: 0,
    x: 5,
    y: 4,
    bounds: BIG,
  });
  fly(sim, 0, 1, 1.2);
  assert.ok(sim.state.y > 4.6, `did not climb: y=${sim.state.y}`);
  assert.ok(sim.state.vy > 1, `climb rate too low: vy=${sim.state.vy}`);

  fly(sim, 0, -1, 5);
  const s = sim.state;
  assert.ok(Math.abs(s.y - CFG.SKID_DROP) < 1e-9, `did not settle on the skids: y=${s.y}`);
  assert.equal(s.grounded, true);
});

test("pilot from parked: rotor spools up under the governor, lifts off, then hands back cleanly", () => {
  const bounds = { minX: 0.35, maxX: 9.9, minY: CFG.SKID_DROP, maxY: 5.2 };
  const sim = createSim({ bounds, x: 5, y: CFG.SKID_DROP, auto: false });
  const behaviour = createBehaviour(sim, { seed: 3 });

  // Still parked while the rotor is slow.
  for (let i = 0; i < Math.round(0.8 / CFG.DT); i++) {
    sim.pilot(0, 0);
    sim.step();
  }
  assert.ok(Math.abs(sim.state.y - CFG.SKID_DROP) < 1e-9, "lifted off before the rotor was up");
  assert.ok(sim.state.omega > 10 && sim.state.omega < CFG.OMEGA_HOVER, `unexpected rotor speed ${sim.state.omega}`);

  // Lifts off and settles into a low hover once the rotor can carry it (no key
  // held): altitude hold must not drift up to the ceiling on its own.
  for (let i = 0; i < Math.round(3 / CFG.DT); i++) {
    sim.pilot(0, 0);
    sim.step();
  }
  const hoverY = sim.state.y;
  assert.ok(hoverY > CFG.SKID_DROP + 0.05, `did not lift off: y=${hoverY}`);
  assert.ok(hoverY < CFG.SKID_DROP + 0.5, `neutral pilot climbed away: y=${hoverY}`);
  assert.ok(Math.abs(sim.state.vy) < 0.15, `not settling into a hover: vy=${sim.state.vy}`);
  assert.ok(sim.state.omega > CFG.OMEGA_HOVER * 0.94, `rotor not governed: omega=${sim.state.omega}`);
  fly(sim, 0, 0, 2);
  assert.ok(sim.state.y < CFG.SKID_DROP + 0.5, `neutral pilot crept upward: y=${sim.state.y}`);
  assert.ok(Math.abs(sim.state.vy) < 0.15, `not holding a hover: vy=${sim.state.vy}`);

  // Fly up and to the right, then exit pilot mode: autopilot takes over airborne.
  fly(sim, 1, 1, 1.5);
  assert.ok(sim.state.y > CFG.SKID_DROP + 0.8, `did not climb with up held: y=${sim.state.y}`);
  assert.ok(sim.state.x > 5.5, `did not fly right: x=${sim.state.x}`);
  assert.ok(sim.state.omega > CFG.OMEGA_HOVER - 0.8, `rotor not at governed RPM: ${sim.state.omega}`);
  sim.state.auto = false;
  behaviour.resumeFromGrab();
  assert.equal(behaviour.state.mode, "takeoff");
  assert.equal(sim.state.auto, true);
  const modes = [behaviour.state.mode];
  for (let i = 0; i < Math.round(16 / CFG.DT); i++) {
    const before = behaviour.state.mode;
    behaviour.update(CFG.DT);
    if (behaviour.state.mode !== before) modes.push(behaviour.state.mode);
    sim.step();
  }
  assert.ok(modes.includes("cruise"), `autopilot did not resume cruise: ${modes.join(" -> ")}`);
  assert.ok(sim.state.y > bounds.minY + 0.5, "autopilot lost altitude after hand-back");

  // Land, then exit pilot while parked: it settles and spools down to rest.
  fly(sim, 0, -1, 8);
  assert.ok(Math.abs(sim.state.y - CFG.SKID_DROP) < 1e-9, "did not touch down under pilot control");
  sim.state.auto = false;
  behaviour.resumeFromGrab();
  assert.equal(behaviour.state.mode, "landing");
  const parked = [behaviour.state.mode];
  for (let i = 0; i < Math.round(14 / CFG.DT); i++) {
    const before = behaviour.state.mode;
    behaviour.update(CFG.DT);
    if (behaviour.state.mode !== before) parked.push(behaviour.state.mode);
    sim.step();
  }
  assert.ok(parked.includes("spindown"), `parked hand-back did not spool down: ${parked.join(" -> ")}`);
  assert.ok(Math.abs(sim.state.y - CFG.SKID_DROP) < 1e-9);
});
