# Style sheet

Art targets for the helicopter. Every asset in `assets/generated/` must follow
this sheet and must be produced through the Codixel pipeline in
`third_party/codixel/core/pixel.js` (see `docs/ART_PIPELINE.md`).

## Subject

- A small light utility helicopter, side view, nose pointing **right**.
- Reads clearly at 1x on a plain background: rounded fuselage, long tail boom
  with a small fin, skid landing gear, two-blade main rotor, tail rotor.
- No ground, no scenery, no pilot detail beyond a single cabin window tone.

## Canvas and scale

| Property | Value |
|---|---|
| Base sprite canvas | 58 x 28 (56 x 26 design + 1 px outline each side) |
| Tilt-ladder frame | 100 x 64, pivot (49, 20) = rotor mast base |
| Rotor overlay frame | 44 x 10, pivot (22, 5); hub centre in body = (29, 3) |
| Blur tilt-ladder frame | 100 x 64, same pivot as the body tilt ladder |
| Tail-rotor overlay frame | 14 x 14, pivot (7, 7); hub centre in body = (4, 8) |
| Shadow sprite | 48 x 12 dithered ellipse |
| Dust ring frame | 96 x 26, pivot (48, 13) = ground contact point under the craft |
| Smoke puff frame | 10 x 10, pivot (5, 5) |
| Tray icon | 16 x 16 (14 x 14 mini design + 1 px outline), plus `tray-icon@2x.png` 32 x 32 |
| Screen scale | integer K = 3 (logical desktop pixels per sprite pixel) |
| Device-pixel scaling | renderer multiplies K by `devicePixelRatio` |
| Anchor (sprite origin in render) | rotor mast base (hub), measured from the canvas top-left |
| Hit test | per-frame alpha bitmask (opaque pixels of the current tilt frame + 2 px tolerance; blur disc + 1 px when turning) |

## Camera and light

- Pure side-on orthographic view, no perspective.
- Key light from **top-left**; rim light on the top-left silhouette edges.
- Shadow direction is down-right.

## Palette rules

- One hue-shifted ramp for the body paint (5 tones, `BODY`): shadows drift
  cool, highlights warm.
- Glass: 4 tones of a cyan-teal ramp (`GLASS`), deep at the top, lighter at
  the sill.
- Accents: 4-tone orange-red rescue ramp (`ACCENT`) for the stripe, fin
  tip and the tail-rotor blade tips.
- Gear / rotor: 3-tone slate ramp (`DARK`).
- One neutral dark outline colour (`OUTLINE`, never pure black).
- Dither only where two bands meet. Total colours: 8-24 (current base: 14).

## Animation vocabulary

- Body tilt ladder: -30 deg .. +30 deg in 5 deg steps (13 poses), built once
  by the Codixel single-bone rig around the rotor mast base (not by runtime
  rotation). Leftward flight mirrors the sprite horizontally in the renderer
  and negates the tilt index so the nose leads.
- Main rotor: `rotor-rest` (parked, drooped blades), 4 slow frames picked from
  `|cos(phase)|` while turning up/spinning down, and one dithered blur disc.
  The blur disc is baked through the same tilt rig (`rotor-blur-tilt-*`,
  13 poses) so it tilts with the fuselage in flight. Cross-fade from slow
  frames to blur over omega 10..22 rad/s; below 0.6 rad/s the rest frame is
  shown.
- Ground shadow: 48 x 12 dithered ellipse on the work-area bottom, fading
  from alpha 0.92 on the pad to 0.50 at 3.2 m altitude.
- Skid compression: no separate frame; the body sprite (with rotor mast)
  dips toward the ground on touchdown from the renderer's gear spring
  (docs/PHYSICS.md), quantised to whole device pixels (max ~1.1 sprite px).
- Dust ring: 6 translucent frames (`dust-ring-0..5.png`, 96 x 26, pivot
  (48, 13)) of an ellipse on the ground plane expanding from rx 9 to 42 px
  (ry = rx / 4) while thinning and fading (alpha 0.8 -> 0.22). Warm sand
  ramp (`DUST_RAMP`, `P.hueRamp` hue 38), ragged angular lobes on the
  leading edge, a sparse Bayer-dithered trailing wake and loose flecks just
  ahead of the front.
- Exhaust smoke: 5 translucent puffs (`smoke-0..4.png`, 10 x 10, pivot
  (5, 5)) growing from radius 2.2 to 4.6 px and fading (alpha 0.8 -> 0.2).
  Cool grey ramp (`SMOKE_RAMP`, `P.hueRamp` hue 214), lit from the top-left,
  Bayer-dithered rim and mottled body so it reads as soft smoke.
- Tray icon: a 14 x 14 mini helicopter (rotor bar, hub, mast, cowl, cabin
  with two glass pixels, boom, orange stripe, struts, skid) shaded from the
  same `BODY` / `GLASS` / `ACCENT` / `DARK` ramps and outlined with `OUTLINE`
  through Codixel; saved at 16 x 16 and 2x (32 x 32).
- Tail rotor: the old baked dark box on the fin is gone from the body; it is
  a separate overlay drawn on the near side of the fin. 14 x 14 frames,
  pivot (7, 7), hub in body pixels (4, 8): the parked drooped frame
  (`tail-rest`, blades at 22 deg sagging at the tips), four slow frames
  stepping the 2-blade prop through 0/45/90/135 deg (blades repeat every
  180 deg), and a dithered translucent blur disc (`tail-blur`). Each blade
  is a crisp 2 px dark slate shaft (`DARK[1]`) with the outer two pixel
  rows in rescue orange (`ACCENT[2]`; `ACCENT[1]` on the parked frame); the
  hub is a 3x3 rounded slate cap lit from the top-left. The blur disc is
  slate with a Bayer-dithered rim and a faint orange tip-stripe ring. The
  renderer cross-fades slow frames to blur over main-rotor omega 5..14
  rad/s; below 0.6 rad/s the rest frame is shown.
- Sound effects (Increment 8, `src/sfx.js`): synthesized Web Audio only — no
  audio files or samples. Rotor chop, turbine whine, airflow hiss and the
  touchdown / engine-cut / relight cues are generated from oscillators,
  filtered noise and gain envelopes; toggled from the tray, default off.

## Motion rules (Codixel "Real physics")

- Document metres-per-pixel and seconds-per-frame in `docs/PHYSICS.md` before
  any affine/pose is authored. Motion uses the physical curves from the sim,
  never hand-tuned easing.
- Rotor frame index derives from rotor angular speed, not from a timer.

## Reference

The sprite is a small hand-authored pixel design (Codixel: "characters drawn
from scratch" work best from only a few pixels), kept as scanline spans in
`tools/art/build-sprites.js`. The public-domain AS355 silhouette in
`tools/art/refs/` was the first attempt's source and is kept for visual
comparison only; provenance is in `docs/CREDITS.md`.
