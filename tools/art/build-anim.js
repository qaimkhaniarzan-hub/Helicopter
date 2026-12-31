"use strict";

// Codixel art pipeline — Increment 5: animation layers.
//
// Builds on the base sprite from build-sprites.js:
//  - heli-body.png            body + mast without main-rotor blades
//  - heli-tilt-{m,p}NN.png    tilt ladder -30..+30 deg in 5 deg steps, rotated
//                             with a Codixel P.Rig single root bone around the
//                             rotor mast base (anchor), on a 100x64 canvas
//  - rotor-{rest,0..3}.png    main-rotor slow frames (2-blade foreshortening
//                             cos(phi): 1, .87, .5, 0) + rest frame w/ droop
//  - rotor-blur.png           dithered translucent disc for high RPM
//  - shadow.png               dithered ground shadow
// and extends assets/generated/manifest.json with rotor, tilt and shadow data.
// Run: node tools/art/build-anim.js

const fs = require("node:fs");
const path = require("node:path");
const P = require("../../third_party/codixel/core/pixel.js");
const S = require("./build-sprites.js");

const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(ROOT, "assets", "generated");
const TMP = path.join(__dirname, "out");

const DARK = S.DARK;
const TILT_STEP = 5;
const TILT_MAX = 30;
const TILT_W = 100, TILT_H = 64, TILT_OFF_X = 20, TILT_OFF_Y = 16;
const TILT_PIVOT = { x: TILT_OFF_X + S.ANCHOR.x, y: TILT_OFF_Y + S.ANCHOR.y };
const ROTOR_W = 44, ROTOR_H = 10;
const ROTOR_PIVOT = { x: 22, y: 5 };
const SHADOW_W = 48, SHADOW_H = 12;

// RGBA helper (P.col only produces opaque colours).
const rgba = (r, g, b, a) => (((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255)) >>> 0;
const rgbOf = (c) => P.unpack(c);

function tiltSuffix(deg) {
  return `${deg < 0 ? "m" : "p"}${String(Math.abs(deg)).padStart(2, "0")}`;
}
function tiltName(deg) {
  return `heli-tilt-${tiltSuffix(deg)}.png`;
}

function buildTiltLadder(body) {
  const rig = new P.Rig(body);
  rig.bone("root", null, S.ANCHOR.x, S.ANCHOR.y);
  rig.bind();
  const frames = {};
  for (let deg = -TILT_MAX; deg <= TILT_MAX; deg += TILT_STEP) {
    const buf = new P.Buf(TILT_W, TILT_H);
    // +deg = nose up = counter-clockwise on screen; Rig angles are clockwise.
    rig.draw(buf, TILT_OFF_X, TILT_OFF_Y, { root: (-deg * Math.PI) / 180 });
    const name = tiltName(deg);
    P.save(buf, path.join(OUT, name));
    frames[deg] = name;
  }
  return frames;
}

// Rotor-blur overlay baked through the same single-bone Codixel rig as the
// body tilt ladder, so the spinning disc tilts with the fuselage. The blur
// source is placed at its hub position inside the 100x64 tilt canvas.
const BLUR_X = 27, BLUR_Y = 14;
function buildBlurLadder(blur) {
  const src = new P.Buf(TILT_W, TILT_H);
  for (let y = 0; y < blur.h; y++)
    for (let x = 0; x < blur.w; x++) {
      const c = blur.px[y * blur.w + x];
      if (c >>> 24) src.pset(BLUR_X + x, BLUR_Y + y, c);
    }
  const rig = new P.Rig(src);
  rig.bone("root", null, TILT_PIVOT.x, TILT_PIVOT.y);
  rig.bind();
  const frames = {};
  for (let deg = -TILT_MAX; deg <= TILT_MAX; deg += TILT_STEP) {
    const buf = new P.Buf(TILT_W, TILT_H);
    rig.draw(buf, 0, 0, { root: (-deg * Math.PI) / 180 });
    const name = `rotor-blur-tilt-${tiltSuffix(deg)}.png`;
    P.save(buf, path.join(OUT, name));
    frames[deg] = name;
  }
  return frames;
}

// Blade plane row 5 == ROTOR_PIVOT.y. Blade half-span from cos(phi).
function rotorFrame(span, opt = {}) {
  const b = new P.Buf(ROTOR_W, ROTOR_H);
  const y = ROTOR_PIVOT.y;
  const s = Math.round(span);
  const x0 = ROTOR_PIVOT.x - s, x1 = ROTOR_PIVOT.x + s;
  for (let x = x0; x <= x1; x++) b.pset(x, y, DARK[2]);
  for (let x = x0 + 2; x <= x1 - 2; x++) b.pset(x, y + 1, DARK[1]);
  if (opt.droop) {
    // Parked blades sag: span 15, tips one and two pixels lower, one pixel thick.
    const cx = ROTOR_PIVOT.x, cy = y;
    for (let dx = -15; dx <= 15; dx++) {
      const a = Math.abs(dx);
      if (a <= 6) continue;
      const sag = a >= 13 ? 2 : 1;
      b.pset(cx + dx, cy + sag, DARK[2]);
      if (a >= 15) b.pset(cx + dx, cy + sag + 1, DARK[1]);
    }
  }
  // hub cap
  for (let x = ROTOR_PIVOT.x - 1; x <= ROTOR_PIVOT.x + 1; x++) {
    b.pset(x, y - 1, DARK[2]);
    b.pset(x, y + 1, DARK[0]);
  }
  return b;
}

function rotorBlurFrame() {
  const b = new P.Buf(ROTOR_W, ROTOR_H);
  const cx = ROTOR_PIVOT.x + 0.5, cy = ROTOR_PIVOT.y + 0.5;
  const [r, g, bl] = rgbOf(DARK[1]);
  for (let y = 0; y < ROTOR_H; y++)
    for (let x = 0; x < ROTOR_W; x++) {
      const dx = (x + 0.5 - cx) / 16, dy = (y + 0.5 - cy) / 2.6;
      const r2 = dx * dx + dy * dy;
      if (r2 > 1) continue;
      const even = ((x + y) & 1) === 0;
      if (r2 < 0.35) b.pset(x, y, rgba(r, g, bl, even ? 0xd0 : 0x70)); // dense core
      else if (r2 < 0.8) b.pset(x, y, rgba(r, g, bl, even ? 0x9c : 0x30)); // dithered body
      else if (even) b.pset(x, y, rgba(r, g, bl, 0x55)); // dithered rim
    }
  return b;
}

function shadowFrame() {
  const b = new P.Buf(SHADOW_W, SHADOW_H);
  const cx = SHADOW_W / 2, cy = SHADOW_H / 2;
  for (let y = 0; y < SHADOW_H; y++)
    for (let x = 0; x < SHADOW_W; x++) {
      const dx = (x + 0.5 - cx) / 22, dy = (y + 0.5 - cy) / 4.6;
      const r2 = dx * dx + dy * dy;
      if (r2 > 1) continue;
      const even = ((x + y) & 1) === 0;
      if (r2 < 0.5) b.pset(x, y, rgba(8, 10, 18, even ? 0x88 : 0x48));
      else if (r2 < 0.85) b.pset(x, y, rgba(8, 10, 18, even ? 0x58 : 0x20));
      else if (even) b.pset(x, y, rgba(8, 10, 18, 0x24));
    }
  return b;
}

function writeAll() {
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(TMP, { recursive: true });

  const base = S.buildSprite();
  const body = S.buildSprite({ noBlades: true }).sprite;
  P.save(body, path.join(OUT, "heli-body.png"));

  const tiltFrames = buildTiltLadder(body);

  const slow = [1, Math.cos(Math.PI / 6), 0.5, 0].map((c, i) => {
    const buf = rotorFrame(15 * c);
    P.save(buf, path.join(OUT, `rotor-${i}.png`));
    return `rotor-${i}.png`;
  });
  const rest = rotorFrame(15, { droop: true });
  P.save(rest, path.join(OUT, "rotor-rest.png"));
  const blur = rotorBlurFrame();
  P.save(blur, path.join(OUT, "rotor-blur.png"));
  const blurTiltFrames = buildBlurLadder(blur);
  const shadow = shadowFrame();
  P.save(shadow, path.join(OUT, "shadow.png"));

  const manifestPath = path.join(OUT, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const b = P.bounds(base.sprite);
  manifest.sprites.heli_body = {
    file: "heli-body.png",
    w: body.w,
    h: body.h,
    anchor: S.ANCHOR,
    hitbox: { x: b.x, y: b.y, w: b.w, h: b.h },
    colors: P.colorCount(body).length,
  };
  manifest.sprites.heli_tilt = {
    w: TILT_W,
    h: TILT_H,
    pivot: TILT_PIVOT,
    step: TILT_STEP,
    max: TILT_MAX,
    frames: tiltFrames,
  };
  manifest.sprites.rotor = {
    w: ROTOR_W,
    h: ROTOR_H,
    pivot: ROTOR_PIVOT,
    // rotor hub centre relative to the body sprite's top-left (sprite pixels)
    hubInBody: { x: 29, y: 3 },
    frames: { rest: "rotor-rest.png", slow, blur: "rotor-blur.png" },
  };
  manifest.sprites.rotor_blur_tilt = {
    w: TILT_W,
    h: TILT_H,
    pivot: TILT_PIVOT,
    step: TILT_STEP,
    max: TILT_MAX,
    frames: blurTiltFrames,
  };
  manifest.sprites.shadow = { file: "shadow.png", w: SHADOW_W, h: SHADOW_H };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

  return { body, base: base.sprite, tiltFrames, blurTiltFrames, rest, slow: slow.length, blur, shadow };
}

module.exports = { tiltName, tiltSuffix, rotorFrame, rotorBlurFrame, shadowFrame, buildBlurLadder, TILT_PIVOT, ROTOR_PIVOT };

if (require.main === module) {
  const r = writeAll();
  // Review sheet: every tilt frame at 4x on a checker background (out/ only).
  const items = [];
  for (let deg = -TILT_MAX; deg <= TILT_MAX; deg += TILT_STEP) {
    items.push({ buf: P.load(path.join(OUT, tiltName(deg))), label: String(deg), scale: 3 });
  }
  P.save(P.sheet(items, { cols: 4, gap: 4, bg: [26, 28, 36], check: [40, 44, 56], labelScale: 1 }), path.join(TMP, "_tilt-sheet.png"));
  const rot = [];
  for (const f of ["rotor-rest.png", "rotor-0.png", "rotor-1.png", "rotor-2.png", "rotor-3.png", "rotor-blur.png"]) {
    rot.push({ buf: P.load(path.join(OUT, f)), label: f.replace("rotor-", "").replace(".png", ""), scale: 5 });
  }
  P.save(P.sheet(rot, { cols: 3, gap: 6, bg: [26, 28, 36], check: [48, 52, 64], labelScale: 1 }), path.join(TMP, "_rotor-sheet.png"));
  console.log("wrote body", r.body.w + "x" + r.body.h, "tilts", Object.keys(r.tiltFrames).length, "rotor frames", r.slow + 2, "shadow", r.shadow.w + "x" + r.shadow.h);
}
