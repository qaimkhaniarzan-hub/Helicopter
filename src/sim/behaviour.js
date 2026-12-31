(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("../config.js"));
  else root.HeliBehaviour = factory(root.HeliConfig);
})(typeof globalThis !== "undefined" ? globalThis : this, function (CFG) {
  "use strict";

  // Autonomous behaviour state machine for the overlay helicopter.
  // One update per fixed sim step, BEFORE sim.step(dt):
  //
  //   rest      parked on the skid line, rotor stopped, waiting
  //   spoolup   governor holds OMEGA_HOVER, collective at zero, still parked
  //   takeoff   autopilot lifts off to a cruise point above the pad
  //   cruise    visit random points, hold a hover at each for a moment
  //   landing   autopilot flies to a pad and presses the skids onto the ground
  //   spindown  collective at zero, rotor coasts down, still parked
  //
  // Modes never skip ahead of the physics: every transition is triggered by
  // the sim state (rotor speed, arrival, ground contact).

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // Small deterministic PRNG (mulberry32) so tests are repeatable. The
  // renderer seeds from Date.now() so each run picks different targets.
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const MODES = ["rest", "spoolup", "takeoff", "cruise", "landing", "spindown"];

  function createBehaviour(sim, opt = {}) {
    const c = sim.config;
    const B = Object.assign({}, c.BEHAVIOUR, opt.behaviour || {});
    const rng = mulberry32(opt.seed ?? 1);
    const rand = (a, b) => a + (b - a) * rng();
    const randi = (a, b) => a + Math.floor(rng() * (b - a + 1));

    const st = {
      mode: "rest",
      timer: Math.max(0, opt.initialRest ?? B.initialRest),
      legsLeft: 0,
      holding: false,
      leg: 0,
      cycle: 0,
      targetX: sim.state.x,
      targetY: sim.state.y,
    };

    function altRange() {
      const b = sim.bounds;
      const lo = Math.min(b.maxY - 0.15, b.minY + B.cruiseAltMin);
      const hi = Math.max(lo, b.maxY - B.topMargin);
      return [lo, hi];
    }

    function xRange() {
      const b = sim.bounds;
      const lo = b.minX + B.edgeMargin;
      const hi = Math.max(lo + 0.05, b.maxX - B.edgeMargin);
      return [lo, hi];
    }

    function pickCruiseTarget() {
      const [xLo, xHi] = xRange();
      const [yLo, yHi] = altRange();
      const b = sim.bounds;
      // Prefer a target on the far side of the screen relative to current x.
      const mid = (xLo + xHi) / 2;
      const span = xHi - xLo;
      let tx = rand(xLo, xHi);
      if (span > 1.2) {
        const dir = sim.state.x > mid ? -1 : 1;
        const r = rand(0.3, 0.85) * span * 0.5;
        tx = clamp(sim.state.x + dir * r, xLo, xHi);
        if (Math.abs(tx - sim.state.x) < Math.min(1.0, span * 0.2)) tx = clamp(tx + dir * 0.8, xLo, xHi);
      }
      // Vary altitude by at least a little unless the range is tiny.
      let ty = rand(yLo, yHi);
      if (yHi - yLo > 0.6) {
        const midY = (yLo + yHi) / 2;
        ty = sim.state.y > midY ? rand(yLo, midY) : rand(midY, yHi);
      }
      st.targetX = clamp(tx, b.minX + 0.4, b.maxX - 0.4);
      st.targetY = clamp(ty, b.minY + 0.3, b.maxY - 0.2);
    }

    function pickLandingSpot() {
      const [xLo, xHi] = xRange();
      const b = sim.bounds;
      st.targetX = clamp(sim.state.x + rand(-B.landDrift, B.landDrift), xLo, xHi);
      st.targetX = clamp(st.targetX, b.minX + 0.4, b.maxX - 0.4);
      st.targetY = b.minY - B.touchdownPress;
    }

    function enter(mode) {
      const s = sim.state;
      st.mode = mode;
      switch (mode) {
        case "rest":
          s.auto = false;
          sim.setGovernor(false);
          sim.control(0, 0);
          st.holding = false;
          break;
        case "spoolup":
          s.auto = false;
          sim.setGovernor(true);
          sim.control(0, 0);
          break;
        case "takeoff": {
          s.auto = true;
          sim.setGovernor(true);
          const [yLo, yHi] = altRange();
          st.legsLeft = randi(B.legMin, B.legMax);
          st.leg = 0;
          st.holding = false;
          st.targetX = clamp(s.x, sim.bounds.minX + B.edgeMargin, Math.max(sim.bounds.minX + B.edgeMargin, sim.bounds.maxX - B.edgeMargin));
          st.targetY = (yLo + yHi) / 2;
          sim.setTarget(st.targetX, st.targetY);
          break;
        }
        case "cruise":
          s.auto = true;
          sim.setGovernor(true);
          st.holding = false;
          sim.setTarget(st.targetX, st.targetY);
          break;
        case "landing":
          s.auto = true;
          sim.setGovernor(true);
          st.holding = false;
          pickLandingSpot();
          st.timer = 0;
          sim.setTarget(st.targetX, st.targetY);
          break;
        case "spindown":
          s.auto = false;
          sim.setGovernor(false);
          sim.control(0, 0);
          break;
        default:
          throw new Error("unknown behaviour mode " + mode);
      }
    }

    function arrived(rPos, rVel) {
      const s = sim.state;
      return Math.hypot(s.x - st.targetX, s.y - st.targetY) < rPos && Math.hypot(s.vx, s.vy) < rVel;
    }

    // Force the starting parked state.
    enter("rest");
    st.timer = Math.max(0, opt.initialRest ?? B.initialRest);

    function update(dt = c.DT) {
      const s = sim.state;
      switch (st.mode) {
        case "rest":
          // Stay parked; the sim holds the skids on the ground.
          st.timer = Math.max(0, st.timer - dt);
          if (st.timer <= 0) enter("spoolup");
          break;

        case "spoolup":
          // Collective stays at zero, so the rotor spools up without lifting.
          if (s.omega >= c.OMEGA_HOVER * B.spoolReady) {
            st.cycle++;
            enter("takeoff");
          }
          break;

        case "takeoff":
          sim.setTarget(st.targetX, st.targetY);
          if (arrived(0.35, 0.4)) {
            if (st.legsLeft <= 0) {
              enter("landing");
            } else {
              pickCruiseTarget();
              enter("cruise");
            }
          }
          break;

        case "cruise":
          if (st.holding) {
            sim.setTarget(st.targetX, st.targetY);
            // Nudge out of the hold if the craft gets blown away.
            if (Math.hypot(s.x - st.targetX, s.y - st.targetY) > 0.6) st.holding = false;
            else if ((st.timer = Math.max(0, st.timer - dt)) <= 0) {
              st.legsLeft--;
              if (st.legsLeft <= 0) enter("landing");
              else {
                st.leg++;
                pickCruiseTarget();
                enter("cruise");
              }
            }
          } else {
            sim.setTarget(st.targetX, st.targetY);
            if (arrived(0.3, 0.3)) {
              st.holding = true;
              st.timer = rand(B.holdMin, B.holdMax);
            }
          }
          break;

        case "landing": {
          const b = sim.bounds;
          // Keep the pad above the skid line while clamping within the screen.
          st.targetX = clamp(st.targetX, b.minX + 0.4, b.maxX - 0.4);
          st.targetY = b.minY - B.touchdownPress;
          sim.setTarget(st.targetX, st.targetY);
          const settled =
            s.grounded &&
            Math.abs(s.vx) < B.settleHorizSpeed &&
            Math.abs(s.vy) < B.settleVertSpeed &&
            Math.abs(s.y - b.minY) < 0.02;
          if (settled) {
            st.timer += dt;
            if (st.timer >= B.settleTime) enter("spindown");
          } else {
            st.timer = 0;
          }
          break;
        }

        case "spindown":
          if (s.omega <= B.omegaStop) {
            st.timer = rand(B.restMin, B.restMax);
            enter("rest");
          }
          break;
      }
      return st;
    }

    // Call after the sim bounds changed (window resize): pull any active target
    // back inside so the craft cannot chase an off-screen point forever.
    function onBoundsChanged() {
      const b = sim.bounds;
      if (st.mode === "landing") {
        st.targetX = clamp(st.targetX, b.minX + 0.4, Math.max(b.minX + 0.4, b.maxX - 0.4));
        st.targetY = b.minY - B.touchdownPress;
      } else if (st.mode === "takeoff" || (st.mode === "cruise" && !st.holding)) {
        const [xLo, xHi] = xRange();
        const [yLo, yHi] = altRange();
        st.targetX = clamp(st.targetX, xLo, Math.max(xLo, xHi));
        st.targetY = clamp(st.targetY, yLo, Math.max(yLo, yHi));
      }
      if (sim.state.auto) sim.setTarget(st.targetX, st.targetY);
    }

    // Called when manual control ends (a drag-grab is released at the synced
    // release point, or arrow-key pilot mode is exited). Near the pad with
    // little speed it settles and runs the normal landing; anywhere else it
    // stabilises to a mid-altitude hover above the current point through the
    // takeoff state, then keeps flying.
    function resumeFromGrab() {
      const s = sim.state;
      const b = sim.bounds;
      if (s.y <= b.minY + 0.45 && Math.hypot(s.vx, s.vy) < 2.0) {
        enter("landing");
        st.targetX = clamp(s.x, b.minX + 0.4, Math.max(b.minX + 0.4, b.maxX - 0.4));
        st.targetY = b.minY - B.touchdownPress;
        st.timer = 0;
        sim.setTarget(st.targetX, st.targetY);
      } else {
        enter("takeoff");
      }
    }

    return { state: st, update, enter, onBoundsChanged, resumeFromGrab, MODES };
  }

  return { createBehaviour, mulberry32, MODES };
});
