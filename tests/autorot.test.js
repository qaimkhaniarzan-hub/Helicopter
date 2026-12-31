"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const CFG = require("../src/config.js");
const { createSim } = require("../src/sim/sim.js");
const { createBehaviour } = require("../src/sim/behaviour.js");

const A = CFG.AUTOROT;
const BOUNDS = { minX: 0.35, maxX: 10.0, minY: CFG.SKID_DROP, maxY: 5.3 };
const BIG = { minX: 0, maxX: 1000, minY: CFG.SKID_DROP, maxY: 2000 };

function hoverSim(opt = {}) {
  return createSim({
    bounds: opt.bounds || BIG,
    x: opt.x ?? 5,
    y: opt.y ?? 4,
    vx: opt.vx ?? 0,
    vy: opt.vy ?? 0,
    omega: CFG.OMEGA_HOVER,
    u: 1,
    theta: 0,
    auto: false,
    governor: true,
  });
}

function flyPilot(sim, tilt, climb, seconds) {
  const n = Math.round(seconds / CFG.DT);
  for (let i = 0; i < n; i++) {
    sim.pilot(tilt, climb);
    sim.step();
  }
  return sim.state;
}

test("autopilot autorotation: engine cut in cruise glides, flares, lands softly, spools down, relights and flies on", () => {
  const sim = createSim({ bounds: BOUNDS, x: 5.2, y: CFG.SKID_DROP, auto: false });
  const beh = createBehaviour(sim, { seed: 7 });
  const modes = [beh.state.mode];
  const phases = [];
  let cut = false;
  let cutAlt = 0;
  let touch = null;
  let minR = 1;
  let flareStartR = null;
  let landR = null;
  let relit = false;
  let relitT = null;
  let prevGrounded = false;
  let glideSink = [];
  const n = Math.round(120 / CFG.DT);
  for (let i = 0; i < n; i++) {
    const s = sim.state;
    // Cut the engine once the craft is holding a cruise hover well above the
    // flare height, so the glide has room to settle at the vAuto sink.
    if (!cut && beh.state.mode === "cruise" && beh.state.holding && s.y - BOUNDS.minY > A.flareAlt + 1.2) {
      sim.setEngineOut(true);
      cut = true;
      cutAlt = s.y - BOUNDS.minY;
    }
    const beforeMode = beh.state.mode;
    beh.update(CFG.DT);
    const st = beh.state;
    if (st.mode !== beforeMode) modes.push(st.mode);
    const beforeVy = s.vy, beforeVx = s.vx;

    if (cut && st.mode === "autorot") {
      if (phases[phases.length - 1] !== st.autorotPhase) {
        phases.push(st.autorotPhase);
        if (st.autorotPhase === "flare") flareStartR = s.omega / CFG.OMEGA_HOVER;
        if (st.autorotPhase === "touchdown") landR = s.omega / CFG.OMEGA_HOVER;
      }
      if (st.autorotPhase === "glide" && s.t > 0) glideSink.push(-s.vy);
      if (st.autorotPhase !== "touchdown") minR = Math.min(minR, s.omega / CFG.OMEGA_HOVER);
    }
    sim.step(CFG.DT);
    if (cut && st.mode === "autorot") {
      if (s.grounded && !prevGrounded && touch === null) touch = { sink: -beforeVy, drift: Math.abs(beforeVx) };
      prevGrounded = s.grounded;
    } else if (cut && touch) {
      prevGrounded = s.grounded;
    }
    if (cut && !relit && !s.engineOut) {
      relit = true;
      relitT = s.t;
      assert.equal(st.mode, "spoolup");
    }
    if (relit && st.mode === "cruise") break;
  }

  assert.ok(cut, "never reached a cruise hover high enough to cut the engine");
  // Modes from the cut onward: autorot -> spindown -> rest -> spoolup ->
  // takeoff -> cruise.
  const modesAfter = modes.slice(modes.indexOf("autorot"));
  const expect = ["autorot", "spindown", "rest", "spoolup", "takeoff", "cruise"];
  let k = 0;
  for (const m of modesAfter) if (m === expect[k]) k++;
  assert.equal(k, expect.length, `expected ${expect.join(" -> ")}, got ${modesAfter.join(" -> ")}`);

  assert.deepEqual(phases, ["glide", "flare", "touchdown"]);
  assert.ok(cutAlt > 2, `cut too low for a meaningful glide: ${cutAlt}`);
  // Glide settles near the vAuto descent target.
  const steadyGlide = glideSink.slice(-8);
  assert.ok(steadyGlide.length > 0);
  for (const v of steadyGlide) assert.ok(v > A.vAuto - 0.4 && v < A.vAuto + 0.4, `glide sink ${v.toFixed(2)} not near ${A.vAuto}`);
  // Rotor windmills at governed RPM through the glide, bleeds some RPM in the
  // flare, never below the floor, and still turns at touchdown.
  assert.ok(minR > 0.85, `rotor RPM fell too far during autorotation: ${minR}`);
  assert.ok(minR < flareStartR - 0.01, `flare did not bleed rotor RPM (start ${flareStartR}, min ${minR})`);
  assert.ok(landR > 1 - A.maxBleed && landR < flareStartR, `rotor RPM at touchdown ${landR}`);
  assert.ok(touch, "never touched down");
  assert.ok(touch.sink < CFG.GROUND.impactSpeed, `autorotation touchdown too hard: ${touch.sink.toFixed(2)} m/s`);
  assert.ok(touch.drift < 0.15, `autorotation touchdown drifted: ${touch.drift.toFixed(2)} m/s`);
  assert.ok(relit && relitT !== null, "engine did not relight after the autorotation landing");
  assert.equal(sim.state.engineOut, false);
});

test("engine cut during spool-up on the ground: no autorotation, rotor coasts, then relights and flies", () => {
  const sim = createSim({ bounds: BOUNDS, x: 5.2, y: CFG.SKID_DROP, auto: false });
  const beh = createBehaviour(sim, { seed: 3 });
  const modes = [beh.state.mode];
  let cut = false;
  for (let i = 0; i < Math.round(60 / CFG.DT); i++) {
    if (!cut && beh.state.mode === "spoolup" && sim.state.omega > 15) {
      sim.setEngineOut(true);
      cut = true;
    }
    const before = beh.state.mode;
    beh.update(CFG.DT);
    if (beh.state.mode !== before) modes.push(beh.state.mode);
    sim.step(CFG.DT);
    if (cut && sim.state.engineOut) {
      // While the engine is out the rotor has no power: the craft stays parked.
      assert.ok(sim.state.y <= BOUNDS.minY + 1e-9, "engine-cut spool-up lifted off the ground");
    }
    if (cut && modes.filter((m) => m === "spoolup").length >= 2 && beh.state.mode === "cruise") break;
  }
  assert.ok(cut);
  let k = 0;
  const expect = ["spoolup", "spindown", "rest", "spoolup", "takeoff", "cruise"];
  for (const m of modes) if (m === expect[k]) k++;
  assert.equal(k, expect.length, `expected ${expect.join(" -> ")}, got ${modes.join(" -> ")}`);
  assert.ok(!modes.includes("autorot"), "autorotation mode must only be used in the air");
});

test("manual pilot autorotation: neutral glides near vAuto and keeps rotor RPM, up flares and bleeds RPM, down dumps", () => {
  const sim = hoverSim({ y: 300 });
  sim.setEngineOut(true);
  flyPilot(sim, 0, 0, 2.5);
  let s = sim.state;
  assert.ok(Math.abs(s.vy + A.vAuto) < 0.45, `neutral glide sink ${s.vy.toFixed(2)} not near -${A.vAuto}`);
  assert.ok(s.omega > CFG.OMEGA_HOVER * 0.99, `neutral glide bled rotor RPM: ${s.omega}`);
  assert.equal(s.governor, false, "governor must be off with the engine out");

  // Down dumps collective: a markedly steeper descent, rotor still turning.
  flyPilot(sim, 0, -1, 1.2);
  s = sim.state;
  assert.ok(s.vy < -(A.vAuto + 1.0), `down did not dump the collective: vy=${s.vy.toFixed(2)}`);
  assert.ok(s.omega > CFG.OMEGA_HOVER * 0.98, `dumping bled rotor RPM: ${s.omega}`);

  // Up flares: sink is arrested and the rotor bleeds while collective is high.
  flyPilot(sim, 0, 0, 0.8);
  const beforeUp = sim.state.vy;
  flyPilot(sim, 0, 1, 1.0);
  s = sim.state;
  assert.ok(s.vy > beforeUp + 0.8, `up did not cushion the descent: ${beforeUp.toFixed(2)} -> ${s.vy.toFixed(2)}`);
  assert.ok(s.omega < CFG.OMEGA_HOVER * 0.97, `flare did not bleed rotor RPM: ${s.omega}`);
  const bled = s.omega;
  assert.ok(bled >= CFG.OMEGA_HOVER * (1 - A.maxBleed) - 1e-6, "rotor RPM fell below the windmill floor");

  // Release: neutral lets the rotor windmill back up toward governed RPM.
  flyPilot(sim, 0, 0, 2.5);
  assert.ok(sim.state.omega > bled + 1.0, `rotor RPM did not recover in neutral: ${bled} -> ${sim.state.omega}`);
});

test("manual pilot autorotation: a flare held far too long bleeds RPM and loses thrust", () => {
  const sim = hoverSim({ y: 300 });
  sim.setEngineOut(true);
  // Full up bleeds 0.05 of hover RPM per second, so 14 s reaches the floor
  // (1 - maxBleed = 0.58) from governed RPM.
  flyPilot(sim, 0, 1, 14);
  const s = sim.state;
  assert.ok(s.omega <= CFG.OMEGA_HOVER * (1 - A.maxBleed) + 1e-6, `long flare did not bleed to the floor: ${s.omega}`);
  // At the RPM floor even full collective cannot hold the craft up.
  assert.ok(s.thrust < CFG.MASS * CFG.GRAVITY * 0.75, `craft still fully supported at the RPM floor: T=${s.thrust}`);
  assert.ok(s.vy < 0, `craft should sink after a long flare: vy=${s.vy}`);
});

test("manual pilot autorotation: neutral glide and a late flare touch down softly", () => {
  const sim = hoverSim({ bounds: BOUNDS, x: 5.2, y: BOUNDS.minY + 3.5 });
  sim.setEngineOut(true);
  let touch = null, pg = false, t = 0;
  for (let i = 0; i < Math.round(12 / CFG.DT); i++) {
    const alt = sim.state.y - BOUNDS.minY;
    // Below 1.6 m hold up while still sinking faster than 0.2 m/s.
    const climb = !sim.state.grounded && alt < 1.6 && sim.state.vy < -0.2 ? 1 : 0;
    sim.pilot(0, climb);
    const beforeVy = sim.state.vy;
    sim.step();
    t += CFG.DT;
    if (sim.state.grounded && !pg && touch === null) touch = -beforeVy;
    pg = sim.state.grounded;
    if (sim.state.grounded && t > 0) break;
  }
  assert.ok(touch !== null, "never touched down");
  assert.ok(touch < CFG.GROUND.impactSpeed, `manual flare touchdown too hard: ${touch.toFixed(2)} m/s`);
  assert.equal(sim.state.grounded, true);
  assert.ok(Math.abs(sim.state.y - BOUNDS.minY) < 1e-9);
  assert.ok(sim.state.omega > CFG.OMEGA_HOVER * 0.8, "rotor stopped before touchdown");
});

test("relighting the engine mid-autorotation resumes normal flight without landing", () => {
  const sim = createSim({ bounds: BOUNDS, x: 5.2, y: CFG.SKID_DROP, auto: false });
  const beh = createBehaviour(sim, { seed: 7 });
  const modes = [beh.state.mode];
  let cut = false, relit = false, autorotT = 0, minAltAfterRelight = Infinity;
  let maxOmega = 0, relitMode = null;
  for (let i = 0; i < Math.round(120 / CFG.DT); i++) {
    const s = sim.state;
    if (!cut && beh.state.mode === "cruise" && beh.state.holding && s.y - BOUNDS.minY > A.flareAlt + 1.2) {
      sim.setEngineOut(true);
      cut = true;
    }
    const before = beh.state.mode;
    beh.update(CFG.DT);
    if (beh.state.mode !== before) modes.push(beh.state.mode);
    if (relit && relitMode === null) relitMode = beh.state.mode;
    // Relight part-way through the glide, still well above the flare height.
    if (cut && !relit && beh.state.mode === "autorot") {
      autorotT += CFG.DT;
      if (autorotT > 0.6) {
        assert.equal(beh.state.autorotPhase, "glide");
        assert.ok(s.y - BOUNDS.minY > A.flareAlt, "relit too low for the test to be meaningful");
        sim.setEngineOut(false);
        relit = true;
      }
    }
    sim.step(CFG.DT);
    if (relit) {
      minAltAfterRelight = Math.min(minAltAfterRelight, sim.state.y - BOUNDS.minY);
      maxOmega = Math.max(maxOmega, sim.state.omega);
    }
    if (relit && beh.state.mode === "cruise") break;
  }
  assert.ok(cut && relit, "engine was never cut or relit");
  assert.equal(relitMode, "takeoff", "manual relight in the air should resume via takeoff");
  assert.ok(!modes.includes("spindown"), `unexpected landing after relight: ${modes.join(" -> ")}`);
  assert.ok(minAltAfterRelight > A.flareAlt - 0.6, `craft sank too far after relight: ${minAltAfterRelight.toFixed(2)} m`);
  assert.ok(sim.state.omega >= CFG.OMEGA_HOVER - 0.5, `rotor did not stay governed after relight: ${sim.state.omega}`);
  assert.ok(maxOmega > 0 && beh.state.mode === "cruise");
});

test("engine cut during the landing flare diverts to autorotation and still lands softly", () => {
  const sim = createSim({ bounds: BOUNDS, x: 5.2, y: CFG.SKID_DROP, auto: false });
  const beh = createBehaviour(sim, { seed: 5 });
  const modes = [beh.state.mode];
  let cut = false, touch = null, pg = false;
  let relit = false;
  for (let i = 0; i < Math.round(180 / CFG.DT); i++) {
    const s = sim.state;
    if (!cut && beh.state.mode === "landing" && beh.state.landPhase === "flare" && !s.grounded) {
      sim.setEngineOut(true);
      cut = true;
    }
    const before = beh.state.mode;
    beh.update(CFG.DT);
    if (beh.state.mode !== before) modes.push(beh.state.mode);
    const beforeVy = s.vy;
    sim.step(CFG.DT);
    if (cut && beh.state.mode === "autorot") {
      if (s.grounded && !pg && touch === null) touch = -beforeVy;
      pg = s.grounded;
    }
    if (cut && !relit && !s.engineOut) relit = true;
    if (relit && beh.state.mode === "cruise") break;
  }
  assert.ok(cut, "never reached a landing flare to cut the engine in");
  assert.ok(modes.includes("autorot"), `landing cut did not enter autorot: ${modes.join(" -> ")}`);
  assert.ok(touch !== null, "diverted autorotation never touched down");
  assert.ok(touch < CFG.GROUND.impactSpeed, `diverted touchdown too hard: ${touch.toFixed(2)} m/s`);
  assert.ok(relit, "engine did not relight after the diverted landing");
});
