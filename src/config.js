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

    // Optional gust field (off by default; deterministic, no RNG)
    WIND: { enabled: false, amp: 0.6, wx: 0.9, wy: 0.7, px: 9, py: 13 },
  };
});
