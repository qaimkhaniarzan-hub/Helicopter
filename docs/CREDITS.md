# Credits and licences

## Codixel

- Repository: https://github.com/mankidev/codixel
- Pinned commit: `604a9dcbcc4e386bc48188b5f7f49099f5d04db7` (submodule at `third_party/codixel`)
- Licence: MIT (see `third_party/codixel/LICENSE`)
- Used for: pixel-art tooling (buffers, palette ramps, outlines, rig, pixel
  checks, PNG/GIF encoding). No Codixel images are shipped — only code.

## Generated art assets

- `assets/generated/heli-base.png`, `heli-body.png`, `heli-tilt-*.png` (13),
  `rotor-*.png` (6), `rotor-blur-tilt-*.png` (13), `tail-rest.png`,
  `tail-0..3.png`, `tail-blur.png`, `shadow.png`, `tray-icon.png`,
  `tray-icon@2x.png`, `dust-ring-*.png` (6), `smoke-*.png` (5) — generated
  by `tools/art/build-sprites.js` and
  `tools/art/build-anim.js` from a hand-authored pixel design (scanline
  spans in `ROWS`, `ICON_ROWS`, and the rotor/shadow/FX density fields in
  those scripts); palette, hue ramps, Bayer dithering, outline, rim light
  and the single-bone `P.Rig` tilt rotations all come from Codixel.
  Original to this project.
- `tools/art/refs/as355-silhouette.svg` — "Silhouette of an Aerospatiale
  (Eurocopter) AS 355 helicopter", Eric Gaba / user:Sting, Wikimedia Commons,
  public domain. Reference / visual comparison only; not shipped in the app.

## Sounds

- No recorded or sampled audio is shipped or downloaded. The optional sound
  effects (`src/sfx.js`, tray toggle "Sound effects", default off) are
  synthesized at runtime from oscillators, filtered noise and gain envelopes
  with the Web Audio API; original to this project. If recorded audio is
  ever added: CC0 or explicitly licensed sources only, never AI-synthesised
  audio, with URL + licence + author recorded here.

## Third-party runtime dependencies

- Electron (MIT)
