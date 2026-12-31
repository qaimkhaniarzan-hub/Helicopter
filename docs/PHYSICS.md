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
  the rotor disc), magnitude `T = kT * omega^2`, so spool-up feels quadratic.
- **Rotor inertia.** `d(omega)/dt = (omega_target - omega) / tau`, with
  `tau_spinup < tau_spindown`. `omega_target` comes from the collective
  command.
- **Hover trim.** `T_hover = m * g`, i.e. `kT * omega_hover^2 = m * g`.
  The autopilot sets collective from a vertical-speed PD and tilt from a
  horizontal-velocity PD, then converts the desired acceleration to an
  attitude via `tan(theta) = a_x / (a_y + g)`.
- **Drag.** Quadratic: `F_drag = -0.5 * rho * Cd * A * |v| * v`, applied
  with separate coefficients for x and y (fuselage is wider than tall).
- **Ground contact.** Skids touch at ground height; normal force only when
  penetrating, Coulomb friction tangentially, small restitution on impact.
- **Wind.** Optional later: low-frequency pseudo-noise gust, enabled by flag.
- **Autorotation.** With the engine off, `omega` decays toward a
  windmill equilibrium proportional to descent speed; flare reduces sink
  rate before touchdown.

## Reference numbers (to be tuned and verified by tests)

| Constant | Value |
|---|---|
| mass `m` | 900 kg |
| `g` | 9.81 m/s^2 |
| hover rotor speed `omega_hover` | 40 rad/s |
| thrust scale `kT` | `m*g / omega_hover^2` |
| rotor inertia `tau_spinup` / `tau_spindown` | 1.2 s / 2.0 s |
| drag `Cd*A_x` / `Cd*A_y` | 1.2 m^2 / 2.4 m^2 |
| air density `rho` | 1.225 kg/m^3 |
| max tilt | 30 deg |
| max speed | ~12 m/s (screen ~ 600 px/s at 0.02 m/px) |

These are mirrored in `src/config.js`. Any tuning change must update both
files and keep the tests green.
