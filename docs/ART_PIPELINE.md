# Art pipeline

The runtime never draws sprites procedurally. All art is generated offline by
the scripts in `tools/art/` using Codixel's `core/pixel.js`, then committed
under `assets/generated/` with a `manifest.json`.

## Steps

1. `node tools/art/build-sprites.js` — builds base sprites and writes PNGs.
2. `node tools/art/checks.js` — validates every generated PNG against the
   manifest and the style rules (dimensions, anchors, palette size, edge
   check). Exits non-zero on failure.
3. The renderer loads `assets/generated/manifest.json` and blits frames
   using `x, y, w, h, anchorX, anchorY, scale`.

## Rules

- Codixel is pinned as a git submodule at `third_party/codixel`. Scripts
  `require('../third_party/codixel/core/pixel.js')` — never a copy.
- Never edit files under `third_party/codixel`; update the pinned commit if a
  change is needed upstream.
- Do not commit intermediate review sheets (`tools/art/out/`) unless they are
  the canonical reference for a phase; they are gitignored.

## Scripts

- `tools/art/build-sprites.js` (`npm run art`) — builds `assets/generated/heli-base.png`
  (static base sprite) and `assets/generated/manifest.json`. The design is a
  hand-authored scanline-span grid (56x26, nose right) in `ROWS` at the top of
  the script; Codixel passes add hue-shifted ramps, banded shading, rim light,
  outline and silhouette cleanup. Result: 58x28, 14 colours, anchor (29, 4) =
  rotor mast base, hitbox = opaque bounds (2, 0, 53, 28). `--grid` dumps the
  material map as ASCII.
- `tools/art/checks.js` (`npm run art:check`) — validates the manifest and sprite
  (size, colour count, dominant colour share, `P.edgeCheck`, anchor/hitbox bounds).
