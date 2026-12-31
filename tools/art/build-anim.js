"use strict";

// Codixel art pipeline — Increment 5/6/7: animation layers, tray icon, FX.
//
// Builds on the base sprite from build-sprites.js:
//  - heli-body.png            body + mast without main-rotor blades
//  - heli-tilt-{m,p}NN.png    tilt ladder -30..+30 deg in 5 deg steps, rotated
//                             with a Codixel P.Rig single root bone around the
//                             rotor mast base (anchor), on a 100x64 canvas
//  - rotor-{rest,0..3}.png    main-rotor slow frames (2-blade foreshortening
//                             cos(phi): 1, .87, .5, 0) + rest frame w/ droop
//  - rotor-blur.png           dithered translucent disc for high RPM
//  - rotor-blur-tilt-{...}.png blur disc baked through the same tilt rig
//  - shadow.png               dithered ground shadow
//  - tray-icon.png / @2x.png  16x16 / 32x32 mini helicopter for the tray
//  - smoke-0..4.png           10x10 translucent exhaust puffs (5 frames)
//  - dust-ring-0..5.png       96x26 translucent rotor-wash ground ring (6 frames)
// and extends assets/generated/manifest.json with all of the above.
// Run: node tools/art/build-anim.js

const fs = require("node:fs");
const path = require("node:path");
const P = require("../../third_party/codixel/core/pixel.js");
const S = require("./build-sprites.js");

const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(ROOT, "assets", "generated");
const TMP = path.join(__dirname, "out");

const { BODY, GLASS, ACCENT, DARK, OUTLINE } = S;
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

// ------------------------------------------------------- tail rotor (Inc. 8)
// The tail rotor is a separate overlay at the fin: a small two-blade prop
// seen face-on, with the rescue-orange tip stripes from the livery. Canvas
// 14x14 with the hub at TAIL_PIVOT; the renderer places the frame so that
// TAIL_HUB is the hub centre in body-sprite pixels. Slow frames step the
// blade through 45 degrees (two blades repeat every 180 degrees); the blur
// frame is a dithered translucent disc with a hint of the orange tip ring.
const TAIL_W = 14, TAIL_H = 14;
const TAIL_PIVOT = { x: 7, y: 7 };
const TAIL_HUB = { x: 4, y: 8 }; // hub in body sprite pixels
const TAIL_R = 6.2; // blade tip radius (px)
const TAIL_ANGLES = [0, 45, 90, 135];

function drawTailBlade(b, deg, opt = {}) {
  const cx = TAIL_PIVOT.x, cy = TAIL_PIVOT.y;
  const a = (deg * Math.PI) / 180;
  const dx = Math.sin(a), dy = -Math.cos(a);
  // Dense ray samples, each painting two adjacent pixels so the blade stays
  // a crisp 2px thick at every angle (vertical, diagonal and horizontal).
  for (const s of [-1, 1]) {
    for (let r = 1.1; r <= TAIL_R + 0.05; r += 0.3) {
      const px = Math.round(cx + dx * r * s);
      let py = Math.round(cy + dy * r * s);
      if (opt.droop && r > 3.8) py += 1; // parked blades sag at the tips
      const c = r > TAIL_R - 1.65 ? (opt.droop ? ACCENT[1] : ACCENT[2]) : DARK[1];
      b.pset(px, py, c);
      b.pset(px + 1, py, c);
    }
  }
}

function drawTailHub(b) {
  const hx = TAIL_PIVOT.x, hy = TAIL_PIVOT.y;
  // 3x3 rounded hub, lit from the top-left like the fuselage.
  const px = [
    [hx - 1, hy - 1, DARK[2]], [hx, hy - 1, DARK[2]], [hx + 1, hy - 1, DARK[1]],
    [hx - 1, hy, DARK[2]], [hx, hy, DARK[2]], [hx + 1, hy, DARK[1]],
    [hx - 1, hy + 1, DARK[1]], [hx, hy + 1, DARK[1]], [hx + 1, hy + 1, DARK[0]],
  ];
  for (const [x, y, c] of px) b.pset(x, y, c);
}

function tailRotorFrame(deg, opt = {}) {
  const b = new P.Buf(TAIL_W, TAIL_H);
  drawTailBlade(b, deg, opt);
  drawTailHub(b);
  return b;
}

function tailRotorBlurFrame() {
  const b = new P.Buf(TAIL_W, TAIL_H);
  const cx = TAIL_PIVOT.x + 0.5, cy = TAIL_PIVOT.y + 0.5;
  const [dr, dg, db] = rgbOf(DARK[1]);
  const [ar, ag, ab] = rgbOf(ACCENT[2]);
  const R = TAIL_R + 0.4;
  for (let y = 0; y < TAIL_H; y++)
    for (let x = 0; x < TAIL_W; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      const r2 = (dx * dx + dy * dy) / (R * R);
      if (r2 > 1) continue;
      const even = ((x + y) & 1) === 0;
      if (r2 < 0.28) b.pset(x, y, rgba(dr, dg, db, even ? 0xd8 : 0x78)); // hub core
      else if (r2 < 0.62) b.pset(x, y, rgba(dr, dg, db, even ? 0x98 : 0x34)); // blade body
      else if (r2 < 0.84) b.pset(x, y, rgba(ar, ag, ab, even ? 0x5c : 0x14)); // tip stripe ring
      else if (even) b.pset(x, y, rgba(dr, dg, db, 0x40)); // dithered rim
    }
  return b;
}

// Tray icon: 14x14 hand-authored mini helicopter (nose right), outlined to
// 16x16 and saved with a 2x @2x representation. All colours come from the
// same Codixel ramps as the main sprite.
const ICON_ROWS = [
  /*  0 */ [],
  /*  1 rotor  */ [[3, 12, "d"]],
  /*  2 hub    */ [[7, 8, "d"]],
  /*  3 mast   */ [[7, 8, "d"], [1, 2, "o"]],
  /*  4 cowl   */ [[6, 10, "b"], [1, 2, "o"]],
  /*  5 cabin  */ [[6, 12, "b"], [9, 11, "w"], [1, 2, "b"]],
  /*  6 cabin  */ [[5, 13, "b"], [9, 12, "w"]],
  /*  7 boom   */ [[2, 5, "b"], [4, 13, "b"], [10, 12, "w"]],
  /*  8 boom   */ [[2, 5, "b"], [4, 13, "b"]],
  /*  9 stripe */ [[2, 13, "o"]],
  /* 10 belly  */ [[5, 12, "b"]],
  /* 11 struts */ [[6, 6, "d"], [11, 11, "d"]],
  /* 12 skid   */ [[5, 12, "d"]],
  /* 13        */ [],
];

function buildTrayIcon() {
  const W = 14, H = 14;
  const mat = new Uint8Array(W * H); // 0 none 1 body 2 glass 3 accent 4 dark
  for (let y = 0; y < H; y++)
    for (const [x0, x1, ch] of ICON_ROWS[y]) {
      const m = ch === "b" ? 1 : ch === "w" ? 2 : ch === "o" ? 3 : 4;
      for (let x = x0; x <= x1 && x < W; x++) mat[y * W + x] = m;
    }
  const top = new Int16Array(W).fill(-1), bot = new Int16Array(W).fill(-1);
  for (let x = 0; x < W; x++)
    for (let y = 0; y < H; y++) {
      if (!mat[y * W + x]) continue;
      if (top[x] < 0) top[x] = y;
      bot[x] = y;
    }
  const src = new P.Buf(W, H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x, m = mat[i];
      if (!m) continue;
      const isTop = y === top[x], isBot = y === bot[x];
      if (m === 1) src.px[i] = BODY[isTop ? 4 : isBot ? 1 : 3];
      else if (m === 2) src.px[i] = GLASS[isTop ? 3 : 2];
      else if (m === 3) src.px[i] = ACCENT[isTop ? 2 : 1];
      else src.px[i] = DARK[isTop ? 2 : 1];
    }
  const icon = P.outline(src, OUTLINE); // 16x16
  return { icon, hi: icon.scaled(2) };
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

// ---------------------------------------------------------------- FX frames
// Effects are authored the same way as the shadow: procedural densities on a
// small pixel grid, ordered Bayer dithering (P.bt / P.ditherIndex) for the
// soft translucent edges, and Codixel hue ramps for the colours. Every frame
// is RGBA with per-pixel alpha so the renderer can blit it straight over the
// desktop.

const SMOKE_W = 10, SMOKE_H = 10, SMOKE_N = 5;
const DUST_W = 96, DUST_H = 26, DUST_N = 6;
const DUST_PIVOT = { x: DUST_W / 2, y: DUST_H / 2 };

// Cool grey exhaust smoke (cool shade, warm lit top) and warm ground dust.
const SMOKE_RAMP = P.hueRamp(5, { hue: 214, shift: 26, sat: 0.14, satDrop: 0.06, light: [0.36, 0.94] });
const DUST_RAMP = P.hueRamp(5, { hue: 38, shift: 16, sat: 0.2, satDrop: 0.1, light: [0.52, 0.95] });

function rampRgba(ramp, idx, alpha) {
  const [r, g, b] = P.unpack(ramp[idx]);
  return rgba(r, g, b, alpha);
}

// One exhaust puff: a lumpy blob whose lobes turn slightly with age, growing
// from 2.2 to 4.6 px radius while its opacity falls from 0.8 to 0.2. Pixels
// are soft: alpha follows density and a Bayer threshold breaks up the rim
// and mottles the body so it reads as smoke, not a rock.
function smokeFrame(k) {
  const b = new P.Buf(SMOKE_W, SMOKE_H);
  const u = k / (SMOKE_N - 1);
  const cx = SMOKE_W / 2 - 0.4 + Math.sin(k * 1.9) * 0.45;
  const cy = SMOKE_H / 2 + Math.cos(k * 1.3) * 0.35;
  const R = 2.2 + 2.4 * P.ease.out(u);
  const A = P.lerp(0.8, 0.2, u);
  for (let y = 0; y < SMOKE_H; y++) {
    for (let x = 0; x < SMOKE_W; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      const ang = Math.atan2(dy, dx);
      const r = Math.hypot(dx, dy);
      const Rl = R * (1 + 0.15 * Math.sin(3 * ang + 0.7 + k * 1.1) + 0.08 * Math.sin(5 * ang - k * 1.7));
      const dens = 1 - r / Rl;
      if (dens <= 0) continue;
      const bt = P.bt(x + k * 2, y + k);
      // Bayer-dithered rim: thin edges dissolve into sparse, faint pixels.
      const cover = dens / 0.55;
      if (cover < bt * 0.85) continue;
      const core = P.clamp(dens / 0.8);
      // Lit from the top-left, shaded bottom-right.
      const lit = P.clamp(0.55 - ((dx + dy) / (Rl * 1.55)) * 0.7);
      const idx = P.ditherIndex(P.lerp(0.18, 0.9, lit), SMOKE_RAMP.length, x + k, y, 0.45);
      const fleck = bt > 0.5 && dens < 0.55 ? 0.65 : 1;
      const alpha = Math.round(255 * P.clamp(A * (0.3 + 0.7 * core) * fleck * (0.55 + 0.45 * P.clamp(cover))));
      if (alpha > 0) b.px[y * SMOKE_W + x] = rampRgba(SMOKE_RAMP, idx, alpha);
    }
  }
  return b;
}

// One rotor-wash dust ring: an ellipse on the ground plane expanding from
// rx 9 to 42 px (ry = rx / 4) while thinning and fading (alpha 0.74 -> 0.18).
// The leading edge is ragged and clumped into angular lobes, a sparse
// Bayer-dithered wake trails inward, and loose flecks scatter just outside.
function dustFrame(k) {
  const b = new P.Buf(DUST_W, DUST_H);
  const u = k / (DUST_N - 1);
  const cx = DUST_W / 2, cy = DUST_H / 2;
  const rx = P.lerp(9, 42, P.ease.out(u));
  const ry = rx * 0.25;
  const A = P.lerp(0.8, 0.22, u);
  for (let y = 0; y < DUST_H; y++) {
    for (let x = 0; x < DUST_W; x++) {
      const nx = (x + 0.5 - cx) / rx, ny = (y + 0.5 - cy) / ry;
      const rr = Math.hypot(nx, ny);
      if (rr > 1.14 || rr < 0.34) continue;
      const ang = Math.atan2(ny, nx);
      // ragged leading edge and an uneven trailing tail, rotating with age
      const edge = 1 + 0.075 * Math.sin(5 * ang + 0.8 + k * 0.9) + 0.04 * Math.sin(9 * ang - k * 1.4);
      const inner = 0.52 + 0.12 * Math.sin(3 * ang - k * 0.7);
      if (rr > edge) {
        // loose grit kicked just ahead of the front: a few dithered flecks
        if (rr > edge + 0.1) continue;
        if (P.noise(x * 0.7, y * 0.9, k * 3 + 1) < 0.62) continue;
        if (P.bt(x + k, y + k * 3) > 0.3) continue;
        const idx = P.ditherIndex(0.55, DUST_RAMP.length, x, y + k, 0.4);
        b.px[y * DUST_W + x] = rampRgba(DUST_RAMP, idx, Math.round(255 * A * 0.45));
        continue;
      }
      if (rr < inner) continue;
      const tb = (rr - inner) / (edge - inner); // 0 trailing -> 1 leading
      // clumps: a few bright angular lobes around the ring, thinner between
      const clump = 0.58 + 0.42 * Math.pow(0.5 + 0.5 * Math.sin(4 * ang + 1.1 + k * 1.6), 1.5) * (0.7 + 0.3 * Math.sin(7 * ang - k * 0.8));
      const dens = Math.pow(tb, 0.7) * (1 - P.clamp((tb - 0.72) / 0.28)) * clump;
      if (dens <= 0.015) continue;
      // Bayer-dithered flecks: thin dust breaks up into sparse pixels.
      const cover = dens / 0.5;
      if (cover < P.bt(x + k * 3, y + k * 2)) continue;
      // Sunlit top of each puff lighter than the underside.
      const lit = P.clamp(0.58 - ny * 0.55 - nx * 0.14);
      const idx = P.ditherIndex(P.lerp(0.14, 0.9, lit), DUST_RAMP.length, x + k, y + k, 0.4);
      const alpha = Math.round(255 * P.clamp(A * (0.3 + 0.7 * dens) * (0.5 + 0.5 * P.clamp(cover))));
      if (alpha > 0) b.px[y * DUST_W + x] = rampRgba(DUST_RAMP, idx, alpha);
    }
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
  const tailSlow = TAIL_ANGLES.map((deg, i) => {
    const buf = tailRotorFrame(deg);
    P.save(buf, path.join(OUT, `tail-${i}.png`));
    return `tail-${i}.png`;
  });
  const tailRest = tailRotorFrame(22, { droop: true });
  P.save(tailRest, path.join(OUT, "tail-rest.png"));
  const tailBlur = tailRotorBlurFrame();
  P.save(tailBlur, path.join(OUT, "tail-blur.png"));
  const shadow = shadowFrame();
  P.save(shadow, path.join(OUT, "shadow.png"));
  const tray = buildTrayIcon();
  P.save(tray.icon, path.join(OUT, "tray-icon.png"));
  P.save(tray.hi, path.join(OUT, "tray-icon@2x.png"));

  const smokeFiles = [];
  for (let k = 0; k < SMOKE_N; k++) {
    P.save(smokeFrame(k), path.join(OUT, `smoke-${k}.png`));
    smokeFiles.push(`smoke-${k}.png`);
  }
  const dustFiles = [];
  for (let k = 0; k < DUST_N; k++) {
    P.save(dustFrame(k), path.join(OUT, `dust-ring-${k}.png`));
    dustFiles.push(`dust-ring-${k}.png`);
  }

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
  manifest.sprites.tail_rotor = {
    w: TAIL_W,
    h: TAIL_H,
    pivot: TAIL_PIVOT,
    // tail-rotor hub centre relative to the body sprite's top-left (sprite pixels)
    hubInBody: TAIL_HUB,
    frames: { rest: "tail-rest.png", slow: tailSlow, blur: "tail-blur.png" },
    translucent: true, // the blur disc uses per-pixel alpha
  };
  manifest.sprites.shadow = { file: "shadow.png", w: SHADOW_W, h: SHADOW_H };
  manifest.sprites.tray_icon = {
    file: "tray-icon.png",
    w: tray.icon.w,
    h: tray.icon.h,
    at2x: "tray-icon@2x.png",
    colors: P.colorCount(tray.icon).length,
  };
  manifest.sprites.smoke = {
    w: SMOKE_W,
    h: SMOKE_H,
    pivot: { x: SMOKE_W / 2, y: SMOKE_H / 2 },
    frames: smokeFiles,
    translucent: true,
  };
  manifest.sprites.dust_ring = {
    w: DUST_W,
    h: DUST_H,
    pivot: DUST_PIVOT,
    frames: dustFiles,
    translucent: true,
    ground: true, // drawn anchored on the ground line, expanding sideways
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

  return {
    body,
    base: base.sprite,
    tiltFrames,
    blurTiltFrames,
    rest,
    slow: slow.length,
    blur,
    tailSlow,
    tailRest,
    tailBlur,
    shadow,
    tray,
    smokeFiles,
    dustFiles,
  };
}

module.exports = {
  tiltName,
  tiltSuffix,
  rotorFrame,
  rotorBlurFrame,
  tailRotorFrame,
  tailRotorBlurFrame,
  shadowFrame,
  smokeFrame,
  dustFrame,
  buildTrayIcon,
  buildBlurLadder,
  TILT_PIVOT,
  ROTOR_PIVOT,
  TAIL_PIVOT,
  TAIL_HUB,
  TAIL_ANGLES,
  DUST_PIVOT,
  SMOKE_N,
  DUST_N,
};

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
  // Tail-rotor review sheet: the frames at 10x plus the body with each frame
  // composited at the hub position (body at 4x) so placement can be judged.
  const tailSheet = [];
  const tailFrames = ["tail-rest.png", "tail-0.png", "tail-1.png", "tail-2.png", "tail-3.png", "tail-blur.png"];
  for (const f of tailFrames) tailSheet.push({ buf: P.load(path.join(OUT, f)), label: f.replace("tail-", "").replace(".png", ""), scale: 10 });
  for (const f of tailFrames) {
    const comp = new P.Buf(r.body.w, r.body.h);
    comp.px.set(r.body.px);
    const tf = P.load(path.join(OUT, f));
    const ox = TAIL_HUB.x - TAIL_PIVOT.x, oy = TAIL_HUB.y - TAIL_PIVOT.y;
    for (let y = 0; y < tf.h; y++)
      for (let x = 0; x < tf.w; x++) {
        const c = tf.px[y * tf.w + x];
        if (!(c >>> 24)) continue;
        const px = ox + x, py = oy + y;
        if (px < 0 || py < 0 || px >= comp.w || py >= comp.h) continue;
        const i = py * comp.w + px;
        if ((c >>> 24) === 255) comp.px[i] = c;
        else if ((comp.px[i] >>> 24) === 0) comp.px[i] = c;
        else {
          const a = (c >>> 24) / 255;
          const [br, bg, bb] = P.unpack(comp.px[i]);
          const [fr, fg, fb] = P.unpack(c);
          comp.px[i] = rgba(Math.round(br + (fr - br) * a), Math.round(bg + (fg - bg) * a), Math.round(bb + (fb - bb) * a), 255);
        }
      }
    tailSheet.push({ buf: comp, label: "body+" + f.replace("tail-", "").replace(".png", ""), scale: 3 });
  }
  P.save(P.sheet(tailSheet, { cols: 6, gap: 6, bg: [26, 28, 36], check: [48, 52, 64], labelScale: 1 }), path.join(TMP, "_tail-rotor-sheet.png"));
  P.save(r.tray.icon.scaled(8), path.join(TMP, "_tray-icon-8x.png"));
  P.save(r.tray.hi.scaled(4), path.join(TMP, "_tray-icon-2x-4x.png"));
  // FX review sheet: dust rings at 3x and smoke puffs at 8x on a dark checker.
  const fx = [];
  for (const f of r.dustFiles) fx.push({ buf: P.load(path.join(OUT, f)), label: f.replace("dust-ring-", "dust ").replace(".png", ""), scale: 3 });
  fx.push({ buf: new P.Buf(1, 1), label: "", scale: 1 });
  for (const f of r.smokeFiles) fx.push({ buf: P.load(path.join(OUT, f)), label: f.replace("smoke-", "smoke ").replace(".png", ""), scale: 8 });
  P.save(P.sheet(fx, { cols: 6, gap: 6, bg: [26, 28, 36], check: [44, 48, 60], labelScale: 1 }), path.join(TMP, "_fx-sheet.png"));
  console.log(
    "wrote body",
    r.body.w + "x" + r.body.h,
    "tilts",
    Object.keys(r.tiltFrames).length,
    "rotor frames",
    r.slow + 2,
    "tail rotor frames",
    r.tailSlow.length + 2,
    "shadow",
    r.shadow.w + "x" + r.shadow.h,
    "tray icon",
    r.tray.icon.w + "x" + r.tray.icon.h,
    "smoke",
    r.smokeFiles.length,
    "dust rings",
    r.dustFiles.length
  );
}
