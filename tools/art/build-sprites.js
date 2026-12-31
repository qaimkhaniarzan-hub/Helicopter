"use strict";

// Codixel art pipeline — Increment 3 (rev 2): static helicopter base sprite.
//
// Hand-authored pixel design (Codixel: small characters from scratch read
// better than a squashed photo). ROWS lists, per scanline, inclusive x spans
// with a material letter; later spans on a row overwrite earlier ones. The
// script then applies Codixel passes: hue-shifted ramps, banded shading,
// rim light, outline and a silhouette cleanup so P.edgeCheck is clean.
// Run: node tools/art/build-sprites.js (add --grid for an ASCII dump).

const fs = require("node:fs");
const path = require("node:path");
const P = require("../../third_party/codixel/core/pixel.js");

const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(ROOT, "assets", "generated");
const TMP = path.join(__dirname, "out");

const W = 56, H = 26;

// Materials: b body, w glass, o accent, s dark gear, r rotor, h hub, e detail.
// Rows 0..25, inclusive x spans [x0, x1, ch]. Nose points right.
// Since Increment 8 the tail rotor is no longer baked into the body: its old
// columns (grid x 2..3, rows 5..9) are gone and tools/art/build-anim.js draws a
// Codixel-rigged spinning tail-rotor overlay at the fin instead.
const ROWS = [
  /*  0 rotor blade   */ [[15, 43, "r"]],
  /*  1 hub + droop   */ [[13, 15, "r"], [27, 30, "h"], [43, 45, "r"]],
  /*  2 hub + mast    */ [[27, 30, "h"], [28, 29, "h"]],
  /*  3 mast + fin    */ [[28, 29, "h"], [6, 7, "o"]],
  /*  4 cowl + fin    */ [[27, 33, "b"], [5, 7, "o"]],
  /*  5               */ [[25, 35, "b"], [4, 7, "b"]],
  /*  6               */ [[24, 37, "b"], [4, 7, "b"]],
  /*  7               */ [[23, 39, "b"], [4, 7, "b"]],
  /*  8 glass top     */ [[22, 41, "b"], [36, 40, "w"], [4, 7, "b"]],
  /*  9               */ [[22, 44, "b"], [35, 43, "w"], [4, 7, "b"]],
  /* 10               */ [[21, 46, "b"], [33, 45, "w"], [4, 7, "b"]],
  /* 11               */ [[21, 48, "b"], [32, 46, "w"], [5, 7, "b"]],
  /* 12 boom + glass  */ [[8, 21, "b"], [5, 7, "b"], [21, 50, "b"], [32, 47, "w"]],
  /* 13               */ [[8, 21, "b"], [5, 7, "b"], [21, 51, "b"], [32, 47, "w"]],
  /* 14               */ [[1, 5, "b"], [21, 52, "b"], [33, 46, "w"]],
  /* 15               */ [[21, 52, "b"], [34, 44, "w"]],
  /* 16               */ [[21, 52, "b"], [36, 41, "w"]],
  /* 17 stripe        */ [[21, 51, "o"]],
  /* 18 stripe        */ [[21, 50, "o"]],
  /* 19 belly         */ [[22, 49, "b"]],
  /* 20               */ [[23, 47, "b"], [29, 30, "s"], [39, 40, "s"]],
  /* 21               */ [[25, 45, "b"], [29, 30, "s"], [39, 40, "s"]],
  /* 22 belly         */ [[27, 43, "b"]],
  /* 23 skid tips     */ [[29, 30, "s"], [39, 40, "s"], [24, 25, "s"], [47, 48, "s"]],
  /* 24 skid          */ [[25, 47, "s"]],
  /* 25 skid          */ [[27, 45, "s"]],
];

// Door pillar splitting the glass into a rear window and a windscreen.
const PILLAR = [[40, 9, 15]]; // [x, y0, y1] body pixels drawn over glass

// Glass highlight: diagonal glint on the windscreen.
const GLINTS = [[45, 11], [44, 10], [46, 12]];

// ------------------------------------------------------------------ palette

// Codixel hue-shifted ramps (shadows drift cool, highlights warm).
const BODY = P.hueRamp(5, { hue: 205, shift: 50, sat: 0.3, satDrop: 0.35, light: [0.5, 0.96] }); // warm white / steel
const GLASS = P.hueRamp(4, { hue: 198, shift: 34, sat: 0.64, satDrop: 0.2, light: [0.14, 0.58] }); // deep cyan glass
const ACCENT = P.hueRamp(4, { hue: 16, shift: 26, sat: 0.88, satDrop: 0.22, light: [0.4, 0.72] }); // rescue orange-red
const DARK = P.hueRamp(3, { hue: 222, shift: 18, sat: 0.2, satDrop: 0.1, light: [0.2, 0.5] }); // rotor / skid slate
const OUTLINE = [20, 21, 32];
const GLINT = [236, 250, 255];

// ------------------------------------------------------------------ spans -> material map

function parseGrid(rows = ROWS, opts = {}) {
  const mat = new Uint8Array(W * H); // 0 none 1 body 2 glass 3 accent 4 dark
  for (let y = 0; y < Math.min(H, rows.length); y++) {
    for (const [x0, x1, ch] of rows[y]) {
      if (opts.noBlades && y <= 1 && ch === "r") continue; // main-rotor blades
      const m = ch === "b" ? 1 : ch === "w" ? 2 : ch === "o" ? 3 : 4;
      for (let x = x0; x <= x1 && x < W; x++) mat[y * W + x] = m;
    }
  }
  for (const [x, y0, y1] of PILLAR)
    for (let y = y0; y <= y1; y++) mat[y * W + x] = 1;
  return mat;
}

// ------------------------------------------------------------------ shading

function buildSprite(opts = {}) {
  const mat = parseGrid(ROWS, opts);

  // Top and bottom body row per column, for top-lit banded shading.
  const top = new Int16Array(W).fill(-1), bot = new Int16Array(W).fill(-1);
  for (let x = 0; x < W; x++)
    for (let y = 0; y < H; y++) {
      if (mat[y * W + x] !== 1) continue;
      if (top[x] < 0) top[x] = y;
      bot[x] = y;
    }

  const out = new P.Buf(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x, m = mat[i];
      if (!m) continue;
      if (m === 1) {
        const t = bot[x] > top[x] ? (y - top[x]) / (bot[x] - top[x]) : 0.4;
        const v = 0.92 - t * 0.8;
        out.px[i] = BODY[P.ditherIndex(v, BODY.length, x, y, 0.3)];
      } else if (m === 2) {
        // glass: deep at the top, lighter toward the sill
        const t = Math.max(0, Math.min(1, (y - 8) / 8));
        out.px[i] = GLASS[P.ditherIndex(0.08 + t * 0.74, GLASS.length, x, y, 0.3)];
      } else if (m === 3) {
        // accent: flat two-tone (upper row lit, lower row base)
        const isTop = mat[(y - 1) * W + x] !== 3;
        out.px[i] = ACCENT[isTop ? 2 : 1];
      } else {
        const isTop = mat[(y - 1) * W + x] !== 4;
        out.px[i] = DARK[isTop ? 2 : 1];
      }
    }
  }

  // glass glint pixels
  for (const [x, y] of GLINTS) if (mat[y * W + x] === 2) out.px[y * W + x] = P.col(GLINT);

  // body rim light on edges facing top-left (Codixel rimLight)
  const bodyOnly = new P.Buf(W, H);
  for (let i = 0; i < W * H; i++) if (mat[i] === 1) bodyOnly.px[i] = out.px[i];
  const rim = P.rimLight(bodyOnly, BODY, { dir: [-1, -1], steps: 1 });
  for (let i = 0; i < W * H; i++) if (mat[i] === 1) out.px[i] = rim.px[i];

  // outline -> 58x28
  let sprite = P.outline(out, OUTLINE);

  // silhouette cleanup: fill 1px crevices with outline colour, drop 1px nubs
  const W2 = sprite.w, H2 = sprite.h;
  const solid = (b, x, y) => x >= 0 && y >= 0 && x < W2 && y < H2 && b.px[y * W2 + x] >>> 24 ? 1 : 0;
  for (let pass = 0; pass < 4; pass++) {
    const b = new P.Buf(W2, H2);
    b.px.set(sprite.px);
    let changed = 0;
    for (let y = 0; y < H2; y++)
      for (let x = 0; x < W2; x++) {
        const s = solid(sprite, x, y);
        const n = solid(sprite, x - 1, y) + solid(sprite, x + 1, y) + solid(sprite, x, y - 1) + solid(sprite, x, y + 1);
        if (s && n <= 1) { b.px[y * W2 + x] = 0; changed++; }
        else if (!s && n >= 3 && x > 0 && y > 0 && x < W2 - 1 && y < H2 - 1) { b.px[y * W2 + x] = P.col(OUTLINE); changed++; }
      }
    sprite = b;
    if (!changed) break;
  }
  return { sprite, mat };
}

// Rotor mast base: grid (28..29, 3) -> +1 for the outline pass -> (29, 4).
const ANCHOR = { x: 29, y: 4 };

function writeOutputs() {
  fs.mkdirSync(OUT, { recursive: true });
  const { sprite, mat } = buildSprite();
  P.save(sprite, path.join(OUT, "heli-base.png"));
  const b = P.bounds(sprite);
  const manifest = {
    version: 1,
    scale: 3,
    sprites: {
      heli_base: {
        file: "heli-base.png",
        w: sprite.w,
        h: sprite.h,
        anchor: ANCHOR,
        hitbox: { x: b.x, y: b.y, w: b.w, h: b.h },
        colors: P.colorCount(sprite).length,
      },
    },
  };
  fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return { sprite, manifest, mat };
}

module.exports = { W, H, ROWS, PILLAR, GLINTS, parseGrid, buildSprite, ANCHOR, BODY, GLASS, ACCENT, DARK, OUTLINE };

if (require.main === module) {
  fs.mkdirSync(TMP, { recursive: true });
  const { sprite, mat } = writeOutputs();
  P.save(sprite.scaled(6), path.join(TMP, "_sprite-6x.png"));
  P.save(sprite.scaled(3), path.join(TMP, "_sprite-3x.png"));
  const ec = P.edgeCheck(sprite);
  console.log("sprite", sprite.w + "x" + sprite.h, "edgeCheck: nubs", ec.nubs.length, "strips", ec.strips.length, "holes", ec.holes.length);
  console.log("colors", P.colorCount(sprite).length);
  if (process.argv.includes("--grid")) {
    const chars = [".", "b", "g", "o", "s"];
    console.log("    " + Array.from({ length: W }, (_, x) => String(x % 10)).join(""));
    for (let y = 0; y < H; y++) {
      let line = String(y).padStart(2) + "  ";
      for (let x = 0; x < W; x++) line += chars[mat[y * W + x]];
      console.log(line);
    }
  }
}
