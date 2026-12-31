# Physics — units and laws

Codixel's "Real physics" rule: set units first, then pick the law of motion
before writing any pose or animation. This file is the single source of truth
for the sim constants; `src/config.js` mirrors the values below.

## Units

| Quantity | Unit | Notes |
|---|---|---|
| Length (world) | metre | sim-internal |
| Time | second | fixed sim step 1/120 s |
| Screen mapping | **0.02 m per sprite pixel** (50 sprite px = 1 m) | at scale K=3, 1 sprite px = 3 desktop px |
| Gravity | 9.81 m/s^2 | real |
| Angle | radian | positive = nose up (counter-clockwise in screen coords) |

## Laws

- **Thrust.** Main-rotor thrust acts along the rotor axis (perpendicular to
  the rotor disc), magnitude `T = kT * omega^2 * u`: quadratic in rotor speed
  `omega`, linear in collective pitch `u`.
- **Rotor inertia & governor.** The rotor is governed toward `omega_hover`
  with a first-order lag: `d(omega)/dt = (omega_target - omega) / tau`, with
  `tau_spinup < tau_spindown` (spool-up from rest, spin-down after shutdown).
  In flight `omega_target = omega_hover`, so RPM stays ~constant like a real
  governor and thrust changes through collective pitch `u`, which itself has
  a fast first-order actuator lag `tau_collective`.
- **Hover trim.** `T_hover = m * g`, i.e. `kT * omega_hover^2 * 1 = m * g`:
  `omega = omega_hover` with `u = 1` holds hover.
- **Autopilot.** Position error -> desired velocity (clamped climb/sink and
  horizontal speed) -> desired acceleration from velocity error (magnitude
  clamped) -> attitude `theta = atan2(-a_x, a_y + g)` clamped to `max_tilt`,
  and collective `u = m * (a_y + g) / (cos(theta) * kT * omega^2)` clamped to
  `[0, collective_max]`. Attitude itself lags `theta_cmd` by `tau_tilt`.
- **Drag.** Quadratic: `F_drag = -0.5 * rho * Cd * A * |v| * v`, applied
  with separate coefficients for x and y. `CdA_x = 50 m^2`, `CdA_y = 80 m^2`
  (streamlined fuselage + rotor disc) give a ~12 m/s full-tilt terminal speed
  at cruise power and a ~13.4 m/s power-off sink rate.
- **Ground contact.** Skids touch at `y = SKID_DROP`; the normal impulse only
  acts when penetrating, restitution `0.15` (impacts under `0.35 m/s` settle
  to zero), and horizontal motion is damped by `exp(-dt * 4.0)` while on the
  ground.
- **Wind.** Optional deterministic gust field (sum of two sines), disabled
  by default (`WIND.enabled = false`).
- **Autorotation.** Planned for the landing/state-machine increment.

## Reference numbers (`src/config.js` mirrors this table)

| Constant | Value |
|---|---|
| mass `m` | 900 kg |
| `g` | 9.81 m/s^2 |
| hover rotor speed `omega_hover` | 40 rad/s (6.4 rev/s) |
| thrust scale `kT` | `m*g / omega_hover^2` = 5.518 N/(rad/s)^2 |
| rotor lags `tau_spinup` / `tau_spindown` | 1.2 s / 2.0 s |
| collective `collective_max` / `tau_collective` | 1.25 / 0.2 s |
| attitude lag `tau_tilt` | 0.18 s |
| max tilt | 30 deg |
| drag areas `CdA_x` / `CdA_y` | 50 m^2 / 80 m^2 (rho 1.225) |
| skid drop (mast base to skid bottom) | 0.48 m = 24 sprite px |
| ground restitution / impact threshold / friction | 0.15 / 0.35 m/s / 4.0 1/s |
| autopilot gains `kpPos` / `kdVel` | 1.2 1/s / 2.4 1/s |
| autopilot limits speed / accel / climb / sink | 6 m/s / 4.5 m/s^2 / 2.5 m/s / 2.0 m/s |
| world scale | 0.02 m per sprite px (at K=3: 150 logical px per m; a 1536 px desktop is ~10.2 m wide) |

These are mirrored in `src/config.js`. Any tuning change must update both
files and keep `npm test` (tests/sim.test.js) green.
