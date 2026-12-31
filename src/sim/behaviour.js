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
  //   autorot   engine failed in flight: glide down toward a pad, flare near
  //             the ground, settle on the skids, then spindown -> rest and
  //             the engine relights for the next flight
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

  const MODES = ["rest", "spoolup", "takeoff", "cruise", "landing", "spindown", "autorot"];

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
      landPhase: "", // landing: "approach" -> "flare" -> "touchdown"
      flareY: 0, // current descent aim point during approach/flare
      autorotPhase: "", // autorot: "glide" -> "flare" -> "touchdown"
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
    }

    // Point the autopilot at the pad and pick the landing phase from where
    // the craft currently is. From cruise (`fromPad` false) it approaches a
    // hover `flareAlt` above the pad, then flares down at `flareSink`. When
    // taking over near the pad (`fromPad` true, manual control hand-back) it
    // starts in the phase matching the current height: high -> approach,
    // low -> flare from here, on the skids -> touchdown press.
    function setupLanding(padX, fromPad) {
      const s = sim.state, b = sim.bounds;
      st.targetX = clamp(padX, b.minX + 0.4, Math.max(b.minX + 0.4, b.maxX - 0.4));
      st.timer = 0;
      const alt = s.y - b.minY;
      if (!fromPad) {
        st.landPhase = "approach";
        st.flareY = b.minY + B.flareAlt;
      } else if (s.grounded || alt <= 0.05) {
        st.landPhase = "touchdown";
        st.flareY = b.minY - B.touchdownPress;
      } else if (alt <= B.flareAlt + 0.05) {
        st.landPhase = "flare";
        st.flareY = s.y;
      } else {
        st.landPhase = "approach";
        st.flareY = b.minY + B.flareAlt;
      }
      st.targetY = st.flareY;
      sim.setTarget(st.targetX, st.targetY);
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
          setupLanding(st.targetX, false);
          break;
        case "spindown":
          s.auto = false;
          sim.setGovernor(false);
          sim.control(0, 0);
          break;
        case "autorot": {
          // Engine failed in flight: pick a pad near where the glide will put
          // us, glide down to flareAlt, flare, settle, then coast down to rest.
          s.auto = false;
          sim.setGovernor(false);
          st.holding = false;
          st.timer = 0;
          st.autorotPhase = "glide";
          const b = sim.bounds;
          const A = c.AUTOROT;
          const tGlide = Math.max(0, s.y - b.minY - A.flareAlt) / A.vAuto;
          const reach = clamp(s.x + s.vx * tGlide * 0.8 + rand(-0.9, 0.9), b.minX + 0.4, Math.max(b.minX + 0.4, b.maxX - 0.4));
          st.targetX = reach;
          st.targetY = b.minY;
          break;
        }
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
      // Engine failure in flight hands the craft to the autorotation mode; on
      // the ground a spool-up attempt is abandoned and the rotor just coasts.
      if (s.engineOut) {
        if (st.mode === "spoolup") enter("spindown");
        else if (!s.grounded && st.mode !== "autorot" && st.mode !== "spindown" && st.mode !== "rest") enter("autorot");
      }
      switch (st.mode) {
        case "rest":
          // Stay parked; the sim holds the skids on the ground. A parked
          // helicopter whose engine was cut relights for the next flight.
          st.timer = Math.max(0, st.timer - dt);
          if (st.timer <= 0) {
            if (s.engineOut) sim.setEngineOut(false);
            enter("spoolup");
          }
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
          const ground = b.minY;
          // Keep the pad inside the screen.
          st.targetX = clamp(st.targetX, b.minX + 0.4, Math.max(b.minX + 0.4, b.maxX - 0.4));
          if (st.landPhase === "approach") {
            // Fly to a hover point flareAlt above the pad, come to rest there,
            // then begin the flare.
            st.flareY = ground + B.flareAlt;
            const aligned =
              s.grounded ||
              (Math.abs(s.x - st.targetX) < B.flareAlignX &&
                Math.abs(s.y - st.flareY) < B.flareAlignAlt &&
                Math.hypot(s.vx, s.vy) < B.flareAlignSpeed);
            if (aligned) {
              st.landPhase = "flare";
              st.flareY = Math.min(s.y, ground + B.flareAlt);
            }
          } else if (st.landPhase === "flare") {
            // Lower the aim point at a steady flareSink until it sits
            // touchdownPress below the skid line; the autopilot tracks it
            // down and presses the skids onto the ground gently.
            st.flareY = Math.max(ground - B.touchdownPress, st.flareY - B.flareSink * dt);
            if (s.grounded) {
              st.landPhase = "touchdown";
              st.timer = 0;
            }
          } else {
            // touchdown: keep pressing the skids while the settle timer runs.
            st.flareY = ground - B.touchdownPress;
          }
          st.targetY = st.flareY;
          sim.setTarget(st.targetX, st.targetY);
          const settled =
            s.grounded &&
            Math.abs(s.vx) < B.settleHorizSpeed &&
            Math.abs(s.vy) < B.settleVertSpeed &&
            Math.abs(s.y - ground) < 0.02;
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

        case "autorot": {
          const b = sim.bounds;
          const ground = b.minY;
          const A = c.AUTOROT;
          if (!s.engineOut) {
            // Engine relit mid-event (tray toggled off): resume normal flight.
            enter(s.grounded ? "spoolup" : "takeoff");
            break;
          }
          if (s.grounded) {
            // Touchdown: drop collective, let the skids settle, then coast down.
            st.autorotPhase = "touchdown";
            sim.control(0, 0);
            const settled =
              Math.abs(s.vx) < B.settleHorizSpeed &&
              Math.abs(s.vy) < B.settleVertSpeed &&
              Math.abs(s.y - ground) < 0.02;
            if (settled) {
              st.timer += dt;
              if (st.timer >= B.settleTime) enter("spindown");
            } else {
              st.timer = 0;
            }
            break;
          }
          st.timer = 0;
          const alt = s.y - ground;
          let vyT, ayFF = 0;
          if (alt > A.flareAlt) {
            st.autorotPhase = "glide";
            vyT = -A.vAuto;
          } else {
            // Flare: sink target falls linearly from vAuto at flareAlt to
            // vTouch at the skid line, with the matching feed-forward
            // deceleration so the collective stays off its stop.
            st.autorotPhase = "flare";
            const k = (A.vAuto - A.vTouch) / A.flareAlt;
            const sink = A.vTouch + k * Math.max(0, alt);
            vyT = -sink;
            ayFF = k * sink;
          }
          st.targetY = ground;
          sim.autorotate(st.targetX, vyT, ayFF);
          break;
        }
      }
      return st;
    }

    // Call after the sim bounds changed (window resize): pull any active target
    // back inside so the craft cannot chase an off-screen point forever.
    function onBoundsChanged() {
      const b = sim.bounds;
      if (st.mode === "landing") {
        st.targetX = clamp(st.targetX, b.minX + 0.4, Math.max(b.minX + 0.4, b.maxX - 0.4));
        if (st.landPhase === "approach") st.flareY = b.minY + B.flareAlt;
        else if (st.landPhase === "flare") st.flareY = clamp(st.flareY, b.minY - B.touchdownPress, b.minY + B.flareAlt);
        else st.flareY = b.minY - B.touchdownPress;
        st.targetY = st.flareY;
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
        setupLanding(s.x, true);
      } else {
        enter("takeoff");
      }
    }

    return { state: st, update, enter, onBoundsChanged, resumeFromGrab, MODES };
  }

  return { createBehaviour, mulberry32, MODES };
});
