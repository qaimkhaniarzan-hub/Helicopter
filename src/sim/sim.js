(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("../config.js"));
  else root.HeliSim = factory(root.HeliConfig);
})(typeof globalThis !== "undefined" ? globalThis : this, function (CFG) {
  "use strict";

  // Fixed-step rigid-body flight model (docs/PHYSICS.md).
  // World: x right (m), y up (m). Ground plane at y = 0.
  // State position (x, y) is the rotor mast base (sprite anchor); the skids
  // touch the ground when y == SKID_DROP.
  //
  // Rotor: governed RPM, first-order spool lag (TAU_SPINUP / TAU_SPINDOWN).
  // Thrust: T = kT * omega^2 * u, u = collective pitch (first-order lag),
  //         kT = m*g / OMEGA_HOVER^2, so u = 1, omega = OMEGA_HOVER holds hover.
  // Tilt theta: + = nose up. Thrust acts along the rotor axis:
  //   F = T * (-sin theta, cos theta). Nose-down (theta < 0) pushes right.

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function createSim(opt = {}) {
    const c = Object.assign({}, CFG, opt.config || {});
    const kT = (c.MASS * c.GRAVITY) / (c.OMEGA_HOVER * c.OMEGA_HOVER);
    const kx = 0.5 * c.RHO * c.CD_A_X;
    const ky = 0.5 * c.RHO * c.CD_A_Y;

    const bounds = Object.assign(
      { minX: 0.6, maxX: 10, minY: c.SKID_DROP, maxY: 8 },
      opt.bounds || {}
    );

    const auto = opt.auto !== false;
    const state = {
      t: 0,
      x: opt.x ?? (bounds.minX + bounds.maxX) / 2,
      y: opt.y ?? c.SKID_DROP,
      vx: opt.vx ?? 0,
      vy: opt.vy ?? 0,
      theta: opt.theta ?? 0, // actual tilt (rad)
      thetaCmd: opt.theta ?? 0,
      omega: opt.omega ?? 0, // rotor speed (rad/s)
      omegaCmd: opt.omegaCmd ?? (auto ? c.OMEGA_HOVER : opt.omega ?? 0),
      governor: opt.governor ?? false, // holds rotor at OMEGA_HOVER
      u: opt.u ?? (auto ? 0 : 1), // collective pitch factor
      uCmd: opt.u ?? (auto ? 0 : 1),
      thrust: 0, // N
      grounded: false,
      auto,
      engineOut: false, // engine failed: rotor windmills, collective = flare
      target: {
        x: opt.target?.x ?? bounds.minX + 0.2,
        y: opt.target?.y ?? bounds.minY + 1.5,
      },
    };

    const sim = {
      config: c,
      kT,
      kx,
      ky,
      bounds,
      state,
      setBounds(b) {
        Object.assign(bounds, b);
      },
      setTarget(x, y) {
        state.target.x = x;
        // Slightly below-ground targets let the autopilot press the skids onto
        // the ground for a firm touchdown instead of hovering a hair above it.
        state.target.y = Math.max(y, c.SKID_DROP - c.BEHAVIOUR.touchdownPress - 0.18);
      },
      // Governor switch (rotor held at OMEGA_HOVER when on, free / commanded 0 off).
      setGovernor(on) {
        state.governor = !!on;
        state.omegaCmd = on ? c.OMEGA_HOVER : 0;
      },
      setAuto(on) {
        state.auto = !!on;
        if (on && !state.engineOut) state.governor = true;
      },
      // Engine failure / relight. With the engine out the governor has no
      // authority: the rotor windmills on the airflow of the descent and the
      // collective becomes the flare control (see AUTOROT in config).
      setEngineOut(on) {
        state.engineOut = !!on;
        if (state.engineOut) {
          state.governor = false;
          state.omegaCmd = 0;
        } else if (state.auto) {
          state.governor = true;
          state.omegaCmd = c.OMEGA_HOVER;
        }
      },
      // Direct control (auto = false): collective pitch + attitude command.
      control(uCmd, thetaCmd) {
        state.uCmd = clamp(uCmd, 0, c.COLLECTIVE_MAX);
        state.thetaCmd = clamp(thetaCmd, -c.MAX_TILT, c.MAX_TILT);
      },
      // Manual piloting for one tick: tilt > 0 banks right (nose down), climb > 0
      // climbs; both normalised to -1..1. Governor on, auto off. Climb selects a
      // target vertical speed (0 when released) tracked with velocity damping;
      // the collective is the bank-compensated thrust demand for that vertical
      // acceleration divided by the thrust available at the current rotor speed,
      // so neutral holds altitude at any bank and a parked craft lifts off as
      // the spooling rotor becomes able to carry it, settling into a hover.
      pilot(tilt, climb) {
        const P = c.PILOT;
        const k = clamp(climb, -1, 1);
        const th = -clamp(tilt, -1, 1) * c.MAX_TILT * P.tiltScale;
        const rotorT = kT * state.omega * state.omega;
        state.auto = false;
        state.thetaCmd = th;
        if (state.engineOut) {
          // Autorotation: the governor is gone and the craft always glides
          // down. Neutral tracks the glide sink -vAuto with collective capped
          // at uTrim, so the windmilling rotor recovers instead of bleeding;
          // up flares toward a gentle climb (cushions the descent, bleeds
          // rotor RPM); down dumps collective for a steeper descent.
          const A = c.AUTOROT;
          state.governor = false;
          state.omegaCmd = 0;
          if (state.grounded) {
            state.uCmd = 0; // no engine: nothing to lift with once on the skids
            return;
          }
          const vyT = k >= 0 ? -A.vAuto + k * (A.vAuto + A.vFlare) : -(A.vAuto + -k * A.vDump);
          const ay = clamp(A.kdVel * (vyT - state.vy), -A.maxAccel, A.maxAccel);
          let u = (c.MASS * (c.GRAVITY + ay)) / Math.max(rotorT * Math.cos(th), 1e-6);
          if (k <= 0) u = Math.min(u, A.uTrim);
          state.uCmd = clamp(u, 0, c.COLLECTIVE_MAX);
          return;
        }
        const vyTarget = k >= 0 ? k * P.maxClimb : k * P.maxSink;
        const ay = clamp(P.kdVel * (vyTarget - state.vy), -P.maxAccel, P.maxAccel);
        const thrustReq = (c.MASS * (c.GRAVITY + ay)) / Math.cos(th);
        state.governor = true;
        state.omegaCmd = c.OMEGA_HOVER;
        state.uCmd = clamp(thrustReq / Math.max(rotorT, 1e-6), 0, c.COLLECTIVE_MAX);
      },
      // Autopilot for engine-out flight: glide toward padX while tracking the
      // commanded vertical speed vyTarget (negative = descent) with the
      // collective limited by the windmilling rotor's thrust. ayFF is a
      // feed-forward vertical acceleration (the flare's constant deceleration)
      // that the velocity-error term trims around. Used by the behaviour's
      // autorotation mode; the governor stays off.
      autorotate(padX, vyTarget, ayFF = 0) {
        const A = c.AUTOROT;
        state.auto = false;
        state.governor = false;
        state.omegaCmd = 0;
        const dvx = clamp((padX - state.x) * c.AUTO.kpPos, -A.maxSpeed, A.maxSpeed);
        const ax = clamp((dvx - state.vx) * A.kdVel, -A.maxAccel, A.maxAccel);
        const ay = clamp(ayFF + (vyTarget - state.vy) * A.kdVel, -A.maxAccel, A.maxAccel);
        const fy = Math.max(ay + c.GRAVITY, 0.5);
        const th = clamp(Math.atan2(-ax, fy), -c.MAX_TILT, c.MAX_TILT);
        state.thetaCmd = th;
        const rotorT = kT * state.omega * state.omega;
        const thrustReq = (c.MASS * fy) / Math.cos(th);
        state.uCmd = clamp(thrustReq / Math.max(rotorT, 1e-6), 0, c.COLLECTIVE_MAX);
      },
      step(dt = c.DT) {
        step(dt);
        return state;
      },
    };

    // Autopilot: position error -> desired velocity -> desired acceleration ->
    // (tilt, vertical thrust demand) -> (thetaCmd, uCmd).
    function autoPilot() {
      const A = c.AUTO;
      const tx = state.target.x - state.x;
      const ty = state.target.y - state.y;
      const dvx = clamp(tx * A.kpPos, -A.maxSpeed, A.maxSpeed);
      const dvy = clamp(ty * A.kpPos, -A.maxSink, A.maxClimb);
      let ax = (dvx - state.vx) * A.kdVel;
      let ay = (dvy - state.vy) * A.kdVel;
      const am = Math.hypot(ax, ay);
      if (am > A.maxAccel) {
        ax *= A.maxAccel / am;
        ay *= A.maxAccel / am;
      }
      // The rotor must at least support the craft: demand fy > 0.
      const fy = Math.max(ay + c.GRAVITY, 1.0);
      const theta = clamp(Math.atan2(-ax, fy), -c.MAX_TILT, c.MAX_TILT);
      state.thetaCmd = theta;
      // Collective: vertical demand / (cos theta * available rotor thrust).
      const rotorT = kT * state.omega * state.omega;
      const thrustReq = (c.MASS * fy) / Math.cos(theta);
      state.uCmd = clamp(thrustReq / Math.max(rotorT, 1e-6), 0, c.COLLECTIVE_MAX);
      state.governor = !state.engineOut;
      if (!state.engineOut) state.omegaCmd = c.OMEGA_HOVER; // governor
    }

    function step(dt) {
      const s = state;
      if (s.auto) autoPilot();
      else if (s.governor) s.omegaCmd = c.OMEGA_HOVER;

      // Attitude, rotor speed and collective actuator lags.
      s.theta += (s.thetaCmd - s.theta) * (1 - Math.exp(-dt / c.TAU_TILT));
      if (s.engineOut) {
        // Autorotation: the engine is gone, so the rotor is driven by the
        // airflow of the descent. Airborne with collective at or below the
        // trim it windmills back toward governed RPM; pulling more collective
        // for the flare cushions the sink but bleeds RPM toward the floor;
        // on the ground it just coasts down.
        const A = c.AUTOROT;
        if (s.grounded) {
          s.omega += (0 - s.omega) * (1 - Math.exp(-dt / c.TAU_SPINDOWN));
        } else if (s.u > A.uTrim) {
          const rMin = 1 - A.maxBleed;
          const r = s.omega / c.OMEGA_HOVER;
          s.omega = Math.max(rMin, r - (s.u - A.uTrim) * A.kBleed * dt) * c.OMEGA_HOVER;
        } else {
          s.omega += (c.OMEGA_HOVER - s.omega) * (1 - Math.exp(-dt / A.tauRotor));
        }
      } else {
        const tau = s.omegaCmd > s.omega ? c.TAU_SPINUP : c.TAU_SPINDOWN;
        s.omega += (s.omegaCmd - s.omega) * (1 - Math.exp(-dt / tau));
      }
      s.u += (s.uCmd - s.u) * (1 - Math.exp(-dt / c.TAU_COLLECTIVE));
      if (s.omega < 0) s.omega = 0;
      if (s.u < 0) s.u = 0;

      // Rotor thrust (quadratic in omega, linear in collective) and drag.
      const T = kT * s.omega * s.omega * s.u;
      s.thrust = T;
      const speed = Math.hypot(s.vx, s.vy);
      let axNet = (-Math.sin(s.theta) * T) / c.MASS - (kx * speed * s.vx) / c.MASS;
      let ayNet = (Math.cos(s.theta) * T) / c.MASS - c.GRAVITY - (ky * speed * s.vy) / c.MASS;

      if (c.WIND.enabled) {
        const W = c.WIND;
        axNet += W.amp * W.wx * Math.sin((s.t / W.px) * Math.PI * 2 + s.x * 0.3);
        ayNet += W.amp * W.wy * Math.sin((s.t / W.py) * Math.PI * 2 + s.y * 0.2);
      }

      // Semi-implicit Euler.
      s.vx += axNet * dt;
      s.vy += ayNet * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.t += dt;

      // Ground contact: normal impulse + Coulomb-like friction.
      if (s.y <= c.SKID_DROP) {
        s.y = c.SKID_DROP;
        if (s.vy < 0) s.vy = -s.vy < c.GROUND.impactSpeed ? 0 : -s.vy * c.GROUND.restitution;
        s.vx *= Math.exp(-dt * c.GROUND.friction);
        s.grounded = true;
      } else {
        s.grounded = false;
      }

      // Soft world bounds: clamp and kill outward velocity.
      if (s.x < bounds.minX) { s.x = bounds.minX; if (s.vx < 0) s.vx = 0; }
      if (s.x > bounds.maxX) { s.x = bounds.maxX; if (s.vx > 0) s.vx = 0; }
      if (s.y > bounds.maxY) { s.y = bounds.maxY; if (s.vy > 0) s.vy = 0; }
    }

    return sim;
  }

  return { createSim, clamp };
});
