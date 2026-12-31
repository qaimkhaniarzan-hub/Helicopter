(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HeliConfig = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Mirrors docs/PHYSICS.md. Units: metres, seconds, radians, kg, newtons.
  return {
    M_PER_SPRITE_PX: 0.02, // 50 sprite px = 1 m
    DT: 1 / 120, // fixed sim step (s)

    GRAVITY: 9.81,
    MASS: 900,

    // Rotor: governed RPM (spools up from rest), thrust via collective pitch.
    OMEGA_HOVER: 40, // rad/s governed flight RPM, kT = m*g / OMEGA_HOVER^2
    OMEGA_MAX: 48,
    TAU_SPINUP: 1.2, // s, rotor acceleration lag
    TAU_SPINDOWN: 2.0, // s, rotor deceleration lag
    COLLECTIVE_MAX: 1.25, // max blade pitch factor (1 = hover trim at OMEGA_HOVER)
    TAU_COLLECTIVE: 0.2, // s, pitch actuator lag
    TAU_TILT: 0.18, // attitude lag toward commanded tilt (s)
    MAX_TILT: Math.PI / 6, // 30 deg

    // Draught / drag: F = -0.5 * rho * CdA * |v| * v
    RHO: 1.225,
    CD_A_X: 50, // m^2, tuned so full-tilt terminal speed ~ 12 m/s
    CD_A_Y: 80,

    // Geometry (sprite pixels from the 58x28 heli_base sprite)
    SKID_DROP: 0.48, // mast base down to skid bottom: 24 sprite px * 0.02 m

    // Autopilot (target seeking + hover trim)
    AUTO: {
      kpPos: 1.2, // desired velocity per metre of remaining distance (1/s)
      kdVel: 2.4, // acceleration per m/s of velocity error (1/s)
      maxSpeed: 6, // m/s, desired-velocity clamp
      maxAccel: 4.5, // m/s^2, desired horizontal-accel clamp (tilt also capped at MAX_TILT)
      maxClimb: 2.5, // m/s
      maxSink: 2.0, // m/s
    },

    // Ground contact
    GROUND: {
      restitution: 0.15,
      impactSpeed: 0.35, // m/s below which a touchdown is treated as settled
      friction: 4.0, // 1/s horizontal damping while on the ground
    },

    // Autonomous behaviour (src/sim/behaviour.js): rest -> spool up -> takeoff
    // -> cruise between random targets -> land -> spool down -> rest.
    BEHAVIOUR: {
      initialRest: 2.0, // s before the first spool-up
      restMin: 3.0, // s parked between flights
      restMax: 6.0,
      spoolReady: 0.96, // fraction of OMEGA_HOVER needed before takeoff
      legMin: 3, // cruise legs per flight
      legMax: 5,
      holdMin: 1.2, // s hovering at each target
      holdMax: 2.8,
      edgeMargin: 0.9, // m from left/right screen edges for cruise targets
      topMargin: 0.45, // m from the top of the work area
      cruiseAltMin: 1.5, // m above the skid line
      landDrift: 1.8, // m, max horizontal offset of the landing spot
      touchdownPress: 0.12, // m the autopilot aims below the skid line to settle
      settleTime: 0.6, // s grounded and slow before spool-down
      settleHorizSpeed: 0.3, // m/s
      settleVertSpeed: 0.25, // m/s
      omegaStop: 0.8, // rad/s, rotor considered stopped
    },

    // Drag-grab spring-damper (renderer, world metres/seconds): the grabbed
    // sprite chases the pointer-held offset; on release the sim resumes with
    // releaseVelScale of the hand velocity (clamped).
    GRAB: {
      stiffness: 110, // 1/s^2
      damping: 15, // 1/s (damping ratio ~0.72)
      groundFriction: 8, // 1/s horizontal damping on the skid line
      releaseVelScale: 0.55,
      maxReleaseVx: 6, // m/s
      maxReleaseVy: 4, // m/s
      hitPad: 2, // sprite pixels of hit-test tolerance around the body
    },

    // Arrow-key piloting (sim.pilot(tilt, climb), normalised -1..1): governor
    // on, manual cyclic and collective. Left/right commands a fraction of
    // MAX_TILT. Up/down picks a target vertical speed (0 at neutral) and the
    // collective tracks it with velocity damping, so releasing the keys holds
    // altitude (a bank-compensated hover trim) instead of drifting; with the
    // rotor spooling up the collective saturates until the rotor can carry it.
    PILOT: {
      tiltScale: 0.7, // fraction of MAX_TILT at full left/right
      maxClimb: 2.0, // m/s vertical speed target at full up
      maxSink: 1.8, // m/s vertical speed target at full down
      kdVel: 3.0, // 1/s, vertical velocity damping (altitude hold at neutral)
      maxAccel: 5.0, // m/s^2 vertical acceleration clamp
    },

    // Optional gust field (off by default; deterministic, no RNG)
    WIND: { enabled: false, amp: 0.6, wx: 0.9, wy: 0.7, px: 9, py: 13 },
  };
});
