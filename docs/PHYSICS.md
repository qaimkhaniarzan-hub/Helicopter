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
- **Autorotation (engine out).** `sim.setEngineOut(true)` cuts the engine:
  the governor loses authority (`omegaCmd = 0`), and the rotor is driven by
  the airflow of the descent instead:
  - airborne with collective `u > u_trim` (1.0): the flare loads the rotor
    and bleeds RPM at `(u - u_trim) * k_bleed` per second (hover-RPM
    fractions; `k_bleed = 0.2`), floored at `1 - max_bleed = 0.58`;
  - airborne with `u <= u_trim`: the rotor windmills back toward
    `omega_hover` with time constant `tau_rotor = 1.1 s`;
  - on the ground: the rotor coasts down with `tau_spindown` (2.0 s).
  Thrust still obeys `T = kT * omega^2 * u`, so a flare held too long past
  the RPM floor cannot carry the weight: at 0.58 hover RPM even
  `collective_max = 1.25` gives only ~0.42 of the craft's weight. Relighting
  (`setEngineOut(false)`) hands the rotor back to the governor when the
  autopilot is in command.
  - **Manual pilot in autorotation** (`sim.pilot` with `engineOut`): the
    same velocity-tracking law as normal piloting, but the collective is
    capped at `u_trim` unless the pilot pulls up: neutral tracks `-v_auto`
    (-2.2 m/s glide), up flares toward `+v_flare` (+0.8 m/s, collective up
    to `collective_max`, bleeding RPM), down dumps toward
    `-(v_auto + v_dump)` (-4.2 m/s). On the skids the collective goes to 0.
  - **Autopilot in autorotation** (`sim.autorotate(padX, vyTarget, ayFF)`):
    lateral velocity tracking toward the pad (`maxSpeed = 2.2 m/s`,
    `kdVel = 3.0 1/s`, `maxAccel = 4.0 m/s^2`), vertical velocity tracking
    of `vyTarget` with feed-forward acceleration `ayFF`, attitude
    `atan2(-ax, ay + g)`, collective from the windmilling rotor's thrust
    `u = m * (ay + g) / (cos(theta) * kT * omega^2)`. Above `flare_alt`
    (2.0 m) the behaviour commands a glide at `-v_auto` (-2.2 m/s). Below
    it the flare law lowers the sink target linearly from `v_auto` at
    `flare_alt` to `v_touch` (0.2 m/s) at the skid line,
    `vyT(alt) = -(v_touch + k * alt)` with
    `k = (v_auto - v_touch) / flare_alt = 1.0 1/s`, plus the matching
    feed-forward deceleration `ayFF = k * (v_touch + k * alt)`. The flare
    bleeds rotor RPM (roughly 1.00 -> 0.90 by touchdown) and touches down
    at ~0.24 m/s, below `GROUND.impactSpeed`, so the skids settle without
    bouncing.

## Autonomous behaviour (`src/sim/behaviour.js`)

One state update per fixed sim step, before `sim.step(dt)`. Modes:

| Mode | Command | Exit condition |
|---|---|---|
| `rest` | parked, collective 0, governor off, rotor coasts to 0 | rest timer expires |
| `spoolup` | parked, governor on, collective 0 (no lift) | `omega >= 0.96 * omega_hover` |
| `takeoff` | autopilot climbs to a point above the pad at mid cruise altitude | within 0.35 m and 0.4 m/s |
| `cruise` | autopilot flies to random targets, holding a hover at each | after `leg` targets (3..5) complete -> `landing` |
| `landing` | approach: autopilot hovers at `flare_alt` above the pad; flare: the aim point descends at `flare_sink` to `touchdown_press` below the skid line; touchdown: keeps pressing the skids | grounded, `|vx| < 0.3`, `|vy| < 0.25`, skid line for 0.6 s |
| `spindown` | parked, collective 0, governor off | `omega <= 0.8 rad/s` -> `rest` |
| `autorot` | engine out in flight: autorotating autopilot glides to a pad, flares below `flare_alt`, settles on the skids, then coasts down | grounded and settled 0.6 s -> `spindown` (which -> `rest`, which relights and -> `spoolup`) |

**Engine-out transitions.** With `state.engineOut` set, `update()` overrides
the normal flow: `spoolup` on the ground is abandoned for `spindown` (no
power, the rotor just coasts); any airborne phase other than `autorot`,
`spindown` or `rest` enters `autorot`. `autorot` picks a pad near where the
glide will put the craft (`x + vx * tGlide * 0.8 +- rand(0.9)`, clamped to
the work area) and clears the mode if the engine is relit mid-air
(`takeoff`, or `spoolup` on the ground). When the rest timer expires with
the engine still out, the behaviour relights the engine (`setEngineOut(false)`)
and spools up for the next flight; the renderer sees the flag flip and
notifies main so the tray checkbox clears. A full autorotation from a
4 m cruise hover takes ~3.7 s to touchdown, then settle 0.6 s, spin-down
~7 s, rest 3-6 s, and relight.

**Autorotation phases (`autorotPhase`).** `glide` above `flare_alt`
(2.0 m): autorotate toward the pad at `-v_auto`. `flare` below `flare_alt`:
the linear sink law above with feed-forward deceleration. `touchdown`:
collective 0, wait for the skid settle conditions (`|vx| < 0.3`,
`|vy| < 0.25`, on the skid line) for 0.6 s, then `spindown`.

Targets: cruise x is picked on the far half of the work area relative to the
current position, y alternates above/below mid altitude, all inside
`[minX + edge_margin, maxX - edge_margin]` and `[maxY - top_margin, maxY]`.
Randomness is a seeded `mulberry32` PRNG: deterministic in tests, seeded from
the clock in the renderer. On window resize, `onBoundsChanged()` pulls the
active target back inside the new bounds.

**Landing sequence (`landPhase`).** `landing` runs three phases:

1. `approach` — fly to the pad and hover `flare_alt` (0.55 m) above the skid
   line. When within `flare_align_x` (0.2 m) horizontally, `flare_align_alt`
   (0.1 m) vertically and `flare_align_speed` (0.35 m/s) the flare starts.
2. `flare` — the vertical aim point starts at the current height and is
   lowered at `flare_sink` (0.36 m/s) until it sits `touchdown_press` below
   the skid line. The autopilot tracks the moving aim point, so the descent
   is a steady gentle sink instead of a dive at a below-ground point; touch-
   down occurs at ~0.32 m/s, below `GROUND.impactSpeed`, so the skids settle
   without bouncing.
3. `touchdown` — the aim point stays `touchdown_press` below the line while
   the skids press down; the settle timer (0.6 s grounded and slow) then
   moves to `spindown`.

When manual control hands back near the pad (`resumeFromGrab()`, see below)
the phase is chosen from the current height: on the skids -> `touchdown`,
up to `flare_alt + 0.05` -> `flare` starting from the current height, higher
-> `approach`.

A full cycle takes roughly 39 s: initial rest 2 s, spool-up ~3.9 s, takeoff
~2.9 s, 3-5 cruise legs of ~2-3 s plus 1.2-2.8 s holds, landing ~5 s
(approach ~1.7 s, flare ~1.6 s, settle 0.6 s), spin-down ~7.8 s, then a
3-6 s rest.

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
  autopilot from the current state. If the engine is cut while piloting, the
  same keys fly the autorotation (neutral glide, up flare, down dump; see
  the Autorotation law) until the engine relights; handing back afterwards
  resumes through `resumeFromGrab()`.
- **Engine-out demo.** The tray checkbox "Cut engine — autorotation demo" or
  Ctrl+Alt+E sends `heli:engine-out` to the renderer, which calls
  `sim.setEngineOut(next)`. With the autopilot in command the behaviour
  flies the autorotation; after the emergency landing the engine relights
  automatically and the renderer reports `heli:engine-relit` so the tray
  checkbox clears. Toggling it off mid-air relights immediately and resumes
  normal flight.
- **Sound effects.** The tray item "Sound effects" (default off) toggles
  fully synthesized Web Audio sounds (`src/sfx.js`, no audio files): rotor
  chop is looped low-passed noise amplitude-modulated at the blade-pass
  rate (`2 * omega`), a turbine whine tracks rotor RPM with two detuned
  oscillators, airflow hiss rises with airspeed, and short cues play on
  touchdown, engine cut and relight. The context is created on first enable;
  an `autoplay-policy=no-user-gesture-required` switch lets it start without
  a click.
- **Pause / resume / quit.** The tray menu pauses or resumes the sim (freezes
  the fixed-step loop and ends pilot mode) and quits the app. The tray icon
  shows the mini helicopter from `tray-icon.png`.

## Visual effects (Increment 7, renderer only)

Effects never feed back into the flight model: they read the sim state and
drive renderer-side springs/particles/frames.

- **Skid gear compression.** A damped spring in sprite pixels,
  `c'' = -k (c - eq) - d c'` with `k = 900 1/s^2` (30 rad/s) and `d = 30 1/s`
  (ratio 0.5), stepped at the 120 Hz sim rate. On the ground the static sag
  is `eq = skid_sag * clamp(1 - T/(m g), 0, 1)` (0.45 px fully loaded), so the
  body settles while parked and rises as thrust takes the weight. On
  touchdown the spring gets a velocity kick `sink * skid_kick` (0.3 px per
  m/s), capped at `skid_max` 1.1 px. The body and rotor are drawn shifted
  down by `round(c * K)` device pixels (so the dip is crisp, whole pixels).
- **Rotor-wash dust ring.** Wash strength
  `w = clamp(1 - alt / dust_alt, 0, 1) * clamp((omega - dust_omega) / 16,
  0, 1)` with `dust_alt = 0.65 m` above the skid line and `dust_omega = 14
  rad/s`. A touchdown with the rotor turning starts a burst ring
  (`dust_touch_time` 0.5 s, strength `0.6 + 0.5 * sink`, clamped to 1). While
  `w >= dust_wash` (0.35) the ring loops (`dust_ring_time` 0.65 s per pass,
  strength `0.4 + 0.6 * (w - dust_wash)/0.45` capped at 1), so dust rolls
  out from under the craft during takeoff, low hover and the landing flare,
  and keeps blowing over the pad after touchdown until the rotor spools
  down past the wash threshold. The 6-frame ring is drawn centred on the
  ground line under the craft.
- **Exhaust smoke.** Puffs spawn from the exhaust port 5 sprite px behind
  and 5 px below the mast base (0.10 m back, 0.10 m down), mirrored by
  heading and rotated by tilt. Emission is `smoke_rate * power * pitch`, with
  `power = clamp((omega - smoke_omega) / (omega_hover - smoke_omega), 0, 1.15)`
  and `pitch = 0.55 + 0.45 * clamp(u / 1.1, 0, 1)`, capped at 48 particles.
  Spawn velocity is the backward body axis (`-heading` rotated by tilt) times
  `smoke_vx * (0.65 + 0.5 * power)` plus a downward kick `smoke_vy = -0.45
  m/s` and +-0.45 m/s spread. Puffs feel drag `exp(-smoke_drag dt)`
  (`smoke_drag = 2.2 1/s`, terminal rise `smoke_buoyancy = 0.5 m/s`) and live
  `smoke_life = 0.95 s` (x 0.75..1.25). Each puff runs through the 5 smoke
  frames over its life with a short fade-in and a quadratic fade-out.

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
- Tail rotor: separate overlay at the fin (hub in body pixels (4, 8)), phase
  integrates `omega * 5` (tail turns 5x the main rotor). Below 0.6 rad/s the
  parked drooped frame is drawn; while turning the 4 slow frames step through
  45 deg of tail phase per frame; from 5 to 14 rad/s main-rotor speed the
  tail cross-fades into its dithered blur disc. The disc's hub centre follows
  the fuselage tilt around the mast anchor (the circle itself is rotation
  invariant); the top-left is snapped to whole device pixels. In normal
  flight and during windmilling autorotation the rotor is always above
  14 rad/s, so the tail shows the blur disc in the air and the slow frames
  only during spool-up and coast-down on the ground.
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
| behaviour landing flare altitude / sink rate | 0.55 m / 0.36 m/s |
| behaviour landing flare alignment x / alt / speed | 0.2 m / 0.1 m / 0.35 m/s |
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
| skid gear sag / kick / max / spring / damping | 0.45 px / 0.3 px per m/s / 1.1 px / 900 1/s^2 / 30 1/s |
| dust wash altitude / min rotor speed / wash threshold | 0.65 m / 14 rad/s / 0.35 |
| dust ring pass / touchdown burst | 0.65 s / 0.5 s |
| smoke min rotor speed / emission rate / max puffs | 12 rad/s / 9 /s / 48 |
| smoke life / jet speed / downward kick / drag / buoyancy / spread | 0.95 s / 1.5 m/s / 0.45 m/s / 2.2 1/s / 0.5 m/s / 0.45 m/s |
| exhaust port (sprite px from mast base) | (-5, +5) |
| autorotation glide / touchdown sink targets | 2.2 m/s / 0.2 m/s |
| autorotation flare altitude / linear slope k | 2.0 m / 1.0 1/s |
| autorotation autopilot gain / accel clamp / pad speed | 3.0 1/s / 4.0 m/s^2 / 2.2 m/s |
| autorotation manual flare / dump targets | +0.8 m/s / -4.2 m/s |
| autorotation bleed trim / bleed rate / RPM floor | u 1.0 / 0.2 per s per u / 0.58 of hover RPM |
| autorotation windmill time constant | 1.1 s |
| engine-out hotkey | Ctrl+Alt+E |
| tail rotor ratio / visual bands (stop / blur start / blur end) | 5x / 0.6 / 5 / 14 main-rotor rad/s |
| sound effects (synthesized WebAudio, tray toggle) | default off |
| world scale | 0.02 m per sprite px (at K=3: 150 logical px per m; a 1536 px desktop is ~10.2 m wide) |

These are mirrored in `src/config.js`. Any tuning change must update both
files and keep `npm test` (`tests/sim.test.js`, `tests/behaviour.test.js`,
`tests/pilot.test.js`, `tests/autorot.test.js`) green.
