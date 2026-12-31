# Art pipeline

The runtime never draws sprites procedurally. All art is generated offline by
the scripts in `tools/art/` using Codixel's `core/pixel.js`, then committed
under `assets/generated/` with a `manifest.json`.

## Steps

1. `node tools/art/build-sprites.js` — builds the base sprite and resets
   `assets/generated/manifest.json`.
2. `node tools/art/build-anim.js` — builds the animation layers (body, tilt
   ladder, rotor frames, tail-rotor frames, blur tilt ladder, shadow), the
   tray icon and the FX frames (dust ring, exhaust smoke), and extends the
   manifest. `npm run art` runs both scripts in order.
3. `node tools/art/checks.js` (`npm run art:check`) — validates every generated
   PNG against the manifest and the style rules (dimensions, anchors, palette
   size, edge check). Exits non-zero on failure.
4. The renderer loads `assets/generated/manifest.json`, preloads every frame
   image once and blits at `x, y, w, h` using manifest pivots and `scale`.

## Rules

- Codixel is pinned as a git submodule at `third_party/codixel`. Scripts
  `require('../third_party/codixel/core/pixel.js')` — never a copy.
- Never edit files under `third_party/codixel`; update the pinned commit if a
  change is needed upstream.
- Do not commit intermediate review sheets (`tools/art/out/`) unless they are
  the canonical reference for a phase; they are gitignored.

## Scripts

- `tools/art/build-sprites.js` — builds `assets/generated/heli-base.png`
  (static base sprite) and writes a fresh `assets/generated/manifest.json`.
  The design is a hand-authored scanline-span grid (56x26, nose right) in
  `ROWS` at the top of the script; Codixel passes add hue-shifted ramps,
  banded shading, rim light, outline and silhouette cleanup. Result: 58x28,
  14 colours, anchor (29, 4) = rotor mast base, hitbox = opaque bounds
  (2, 0, 53, 28). `--grid` dumps the material map as ASCII. The base design
  no longer bakes in a tail rotor (its old grid columns x 2..3, rows 5..9,
  were removed in Increment 8); the fin is plain body and the tail rotor is
  a separate Codixel overlay from `build-anim.js`. Also exports
  `buildSprite({ noBlades: true })` for `build-anim.js`.
- `tools/art/build-anim.js` — builds the Increment 5 animation layers with
  Codixel `P.Rig` / `P.Buf` / `P.save`:
  - `heli-body.png` — body without main-rotor blades, 58x28, anchor (29, 4);
    hub/mast included.
  - `heli-tilt-{m30..p30}.png` — 13 body tilt frames, -30..+30 deg in 5 deg
    steps, 100x64, pivot (49, 20), built with one root bone and rendered at
    offset (20, 16).
  - `rotor-rest.png`, `rotor-0..3.png`, `rotor-blur.png` — 44x10 rotor
    overlay frames (pivot (22, 5)): drooped parked blades, four foreshortened
    spans (1, .87, .5, 0), and the dithered translucent blur disc.
  - `rotor-blur-tilt-{m30..p30}.png` — the blur disc composited at (27, 14)
    in the tilt canvas and rotated through the same rig, 100x64, pivot
    (49, 20), so the disc tilts with the fuselage.
  - `tail-rest.png`, `tail-0..3.png`, `tail-blur.png` — 14x14 tail-rotor
    overlay frames, pivot (7, 7), hub in body (4, 8): drooped parked prop,
    four blade angles (0/45/90/135 deg) built ray-by-ray in `drawTailBlade`
    (2 px `DARK[1]` shaft, `ACCENT[2]` tips, `ACCENT[1]` when parked) with a
    3x3 lit slate hub, and the dithered translucent blur disc with a faint
    orange tip ring. Manifest entry `tail_rotor` carries `translucent: true`.
  - `shadow.png` — 48x12 dithered ellipse.
  - `tray-icon.png`, `tray-icon@2x.png` — 16x16 tray icon (a 14x14
    hand-authored mini helicopter in `ICON_ROWS` outlined to 16x16 with
    `P.outline`) and its 2x 32x32 copy for high-DPI taskbars.
  - `dust-ring-0..5.png` — 96x26 translucent rotor-wash ground rings, pivot
    (48, 13). Procedural density fields in `dustFrame(k)` (ellipse expanding
    rx 9 -> 42 px, angular lobes, trailing wake, loose flecks) with Bayer
    dithering (`P.bt`) and the warm `DUST_RAMP` hue ramp; per-pixel alpha.
  - `smoke-0..4.png` — 10x10 translucent exhaust puffs, pivot (5, 5).
    Lumpy radial puffs in `smokeFrame(k)` (radius 2.2 -> 4.6 px, dithered
    rim and mottle) with the cool `SMOKE_RAMP` hue ramp; per-pixel alpha.
  The script extends `manifest.json` with `heli_body`, `heli_tilt`, `rotor`,
  `rotor_blur_tilt`, `tail_rotor`, `shadow`, `tray_icon`, `smoke` and
  `dust_ring` (the two FX entries and `tail_rotor` carry
  `translucent: true`), and writes review sheets and previews
  (`tools/art/out/_tilt-sheet.png`, `_rotor-sheet.png`,
  `_tail-rotor-sheet.png`, `_fx-sheet.png`, `_tray-icon-8x.png`,
  `_tray-icon-2x-4x.png`).
- `tools/art/checks.js` (`npm run art:check`) — validates the manifest and
  every PNG (size, colour count 8..24, dominant colour share <= 50%,
  `P.edgeCheck`, anchor/hitbox/pivot bounds, full frame lists including
  nested frame objects, `translucent` FX frames must contain both clear and
  semi-transparent pixels, and `at2x` files at double size).
