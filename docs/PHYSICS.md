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
  ground. The autopilot's target may be set slightly below the skid line
  (`touchdown_press = 0.12 m`) so it presses the skids onto the ground for a
  firm touchdown instead of hovering a hair above it.
- **Wind.** Optional deterministic gust field (sum of two sines), disabled
  by default (`WIND.enabled = false`).
- **Autorotation.** Planned for a later increment; not implemented yet.

## Autonomous behaviour (`src/sim/behaviour.js`)

One state update per fixed sim step, before `sim.step(dt)`. Modes:

| Mode | Command | Exit condition |
|---|---|---|
| `rest` | parked, collective 0, governor off, rotor coasts to 0 | rest timer expires |
| `spoolup` | parked, governor on, collective 0 (no lift) | `omega >= 0.96 * omega_hover` |
| `takeoff` | autopilot climbs to a point above the pad at mid cruise altitude | within 0.35 m and 0.4 m/s |
| `cruise` | autopilot flies to random targets, holding a hover at each | after `leg` targets (3..5) complete -> `landing` |
| `landing` | autopilot flies to a pad inside the screen and aims `touchdown_press` below the skid line | grounded, `|vx| < 0.3`, `|vy| < 0.25`, skid line for 0.6 s |
| `spindown` | parked, collective 0, governor off | `omega <= 0.8 rad/s` -> `rest` |

Targets: cruise x is picked on the far half of the work area relative to the
current position, y alternates above/below mid altitude, all inside
`[minX + edge_margin, maxX - edge_margin]` and `[maxY - top_margin, maxY]`.
Randomness is a seeded `mulberry32` PRNG: deterministic in tests, seeded from
the clock in the renderer. On window resize, `onBoundsChanged()` pulls the
active target back inside the new bounds.

A full cycle takes roughly 36 s: initial rest 2 s, spool-up ~3.9 s, takeoff
~2.8 s, 3-5 cruise legs of ~2-3 s plus 1.2-2.8 s holds, landing ~4 s,
spin-down ~8 s, then a 3-6 s rest.

## Manual control and interaction (Increment 6)

The overlay is click-through by default
(`setIgnoreMouseEvents(true, { forward: true })`). The renderer hit-tests the
current frame's opaque pixels via an alpha bitmask (body frame with 2 px
tolerance, plus the blur disc with 1 px while the rotor turns); when the
cursor is over the helicopter it asks main to make the window interactive and
shows a grab cursor, and releases it when the cursor moves off. Every manual
path hands back through `behaviour.resumeFromGrab()`: near the pad and slow
-> `landing` (settle, then spindown), anywhere else -> `takeoff` (stabilise at
mid altitude, then cruise).

- **Drag-grab.** Holding the left button on the sprite carries the craft with
  a spring-damper in world metres, `p'' = k(target - p) - c p'` (stiffness
  110 1/s^2, damping 15 1/s, damping ratio ~0.72) chasing the pointer minus
  the grab offset; the target is clamped to the work-area bounds, with extra
  ground friction (8 1/s) on the skid line. Tilt follows the spring's
  horizontal acceleration like the autopilot's thrust-vector demand
  (`atan2(-ax, g + max(ay, 0))`, same `tau_tilt`). The rotor is held at hover
  RPM while carried. On release the sim is synced to the spring state with
  `releaseVelScale` of the hand velocity (clamped to 6 m/s horizontal, 4 m/s
  vertical), so a flick throws the craft and the autopilot recovers.
- **Arrow-key piloting.** The tray item "Pilot with arrow keys" (or the global
  shortcut Ctrl+Alt+P) makes the overlay focusable and hands control to
  `sim.pilot(tilt, climb)` with the governor on and autopilot off. Left/right
  (or A/D) bank, up/down (or W/S) climb/descend. `tilt` commands
  `-tilt * tiltScale * MAX_TILT` (right = nose down, 21 deg at full press).
  `climb` selects a vertical-speed target (0 when released; +2.0 m/s full up,
  -1.8 m/s full down) tracked by `ay = clamp(kdVel * (vyTarget - vy),
  +-maxAccel)`, and the collective is
  `u = m * (g + ay) / (cos(theta) * kT * omega^2)` clamped to
  `[0, collective_max]`. With neutral keys this is a bank-compensated altitude
  hold; with a slow rotor the collective saturates at `collective_max` (1.25
  needs `omega >= 40 / sqrt(1.25) = 35.8 rad/s`), so a parked craft lifts off
  into a low hover of a few centimetres once the rotor can carry it instead of
  climbing away. Esc, clicking another window (after the 0.7 s arming delay),
  pausing, or unticking the tray item ends pilot mode and hands back to the
  autopilot from the current state.
- **Pause / resume / quit.** The tray menu pauses or resumes the sim (freezes
  the fixed-step loop and ends pilot mode) and quits the app. The tray icon
  shows the mini helicopter from `tray-icon.png`.

## Animation mapping (renderer)

These mappings depend only on the sim state, so they are identical whether
the autopilot, a drag-grab or arrow-key piloting is in command.

- The rotor visual state derives from `omega`, never from a timer: below
  `0.6 rad/s` the drooped rest frame is drawn; while turning up/down the
  phase integrates `omega * dt` and picks one of 4 slow frames from
  `|cos(phase)|`; from `10` to `22 rad/s` the slow frame cross-fades into the
  dithered blur disc, which is drawn from the tilt-rig-baked ladder so it
  follows the body tilt.
- Body tilt frame index is `round(theta * 180/pi / 5 deg)` clamped to ±30 deg.
  When flying left (sustained `vx < -0.35 m/s`) the sprite is mirrored and
  the tilt index is negated, so the nose leads the motion.
- Ground shadow alpha fades from 0.92 on the pad to 0.50 at 3.2 m altitude.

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
| behaviour rest timers (initial / min / max) | 2.0 s / 3.0 s / 6.0 s |
| behaviour spool-ready fraction / stop speed | 0.96 of hover omega / 0.8 rad/s |
| behaviour cruise legs per flight | 3..5 |
| behaviour hold per target | 1.2..2.8 s |
| behaviour margins (edge / top) | 0.9 m / 0.45 m |
| behaviour cruise minimum altitude above skid line | 1.5 m |
| behaviour landing drift / touchdown press | 1.8 m / 0.12 m |
| behaviour settle time / speed thresholds | 0.6 s / 0.3 m/s horiz, 0.25 m/s vert |
| rotor visual bands (stop / blur start / blur end) | 0.6 / 10 / 22 rad/s |
| grab spring stiffness / damping / ground friction | 110 1/s^2 / 15 1/s / 8 1/s |
| grab release velocity scale / clamps | 0.55 / 6 m/s horiz, 4 m/s vert |
| hit-test tolerance (body / blur disc) | 2 px / 1 px |
| pilot tilt scale | 0.7 of MAX_TILT (21 deg) |
| pilot vertical speed targets (up / down) | 2.0 m/s / 1.8 m/s |
| pilot vertical damping / accel clamp | 3.0 1/s / 5.0 m/s^2 |
| pilot hand-back pad margin / speed | 0.45 m above skid line / 2.0 m/s |
| pilot arming delay / hotkey | 700 ms / Ctrl+Alt+P |
| world scale | 0.02 m per sprite px (at K=3: 150 logical px per m; a 1536 px desktop is ~10.2 m wide) |

These are mirrored in `src/config.js`. Any tuning change must update both
files and keep `npm test` (`tests/sim.test.js`, `tests/behaviour.test.js`,
`tests/pilot.test.js`) green.
