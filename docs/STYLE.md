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
| Sprite canvas (base pixels) | 58 x 28 (56 x 26 design + 1 px outline each side) |
| Screen scale | integer K = 3 (desktop pixels per sprite pixel) — 174 x 84 on screen |
| Device-pixel scaling | renderer multiplies K by `devicePixelRatio` |
| Anchor (sprite origin in render) | rotor mast base (hub), measured from the canvas top-left |
| Collision / hit box | body rectangle excluding blades (generous for grabbing) |

## Camera and light

- Pure side-on orthographic view, no perspective.
- Key light from **top-left**; rim light on the top-left silhouette edges.
- Shadow direction is down-right.

## Palette rules

- One hue-shifted ramp for the body paint: shadows drift toward blue-violet,
  highlights toward warm yellow-green.
- One neutral dark outline colour derived from the body ramp's darkest tone
  (never pure black).
- Glass: 3 tones of a cyan-teal ramp, darkest at the top edge.
- Accents: single saturated orange for the tail fin tip / stripe, single
  yellow for nav light, single red for beacon.
- Max 5 tones per material. Dither only where two bands meet.
- Total colours in the final sprite: 16-24.

## Animation vocabulary

- Body tilt ladder: -30 deg .. +30 deg in 5 deg steps (13 poses), mirrored
  from the centre pose; rotation is done by Codixel bones, not by canvas
  rotation at runtime.
- Main rotor RPM bands: stopped, idle/turning (4 blade positions),
  full blur (dithered disc, 3 frames).
- Tail rotor: 4 frames tied to the same RPM phase.
- Skid compression: 1-2 px squeeze on touchdown.
- Effects: exhaust smoke wisps, landing dust ring, ground shadow.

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
