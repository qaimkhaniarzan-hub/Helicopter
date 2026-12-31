"use strict";

// Codixel art pipeline — Increment 3: static helicopter base sprite.
//
// Reference: public-domain silhouette of an Aerospatiale AS355 Ecureuil 2
// (tools/art/refs/as355-silhouette.svg — Eric Gaba / user:Sting, public domain).
// Pipeline: flatten SVG -> rasterise -> coverage mask 54x34 (nose right) ->
// per-pixel material pass -> Codixel hue-shifted ramps, dither strips,
// outline and rim light -> 56x36 sprite. Run: node tools/art/build-sprites.js

const fs = require("node:fs");
const path = require("node:path");
const P = require("../../third_party/codixel/core/pixel.js");

const ROOT = path.resolve(__dirname, "..", "..");
const REF = path.join(__dirname, "refs", "as355-silhouette.svg");
const OUT = path.join(ROOT, "assets", "generated");
const TMP = path.join(__dirname, "out");

const WORLD_W = 56, WORLD_H = 36;
const INNER_W = 54, INNER_H = 34;

// ------------------------------------------------------------------ SVG parsing

function svgPathsToPolygons(d, steps = 8) {
  const tokens = d.match(/[MLCz]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || [];
  const polys = [];
  let cur = null, i = 0, x = 0, y = 0, startX = 0, startY = 0, cmd = null;
  const next = () => parseFloat(tokens[i++]);
  while (i < tokens.length) {
    if (/^[MLCz]$/i.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === "z" || cmd === "Z") {
        if (cur) cur.push([startX, startY]);
        cur = null;
        continue;
      }
    }
    if (cmd === "M") {
      x = next(); y = next(); startX = x; startY = y;
      cur = [[x, y]]; polys.push(cur); cmd = "L";
    } else if (cmd === "L") {
      x = next(); y = next();
      cur.push([x, y]);
    } else if (cmd === "C") {
      const x1 = next(), y1 = next(), x2 = next(), y2 = next(), x3 = next(), y3 = next();
      const x0 = x, y0 = y;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps, u = 1 - t;
        cur.push([
          u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
          u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
        ]);
      }
      x = x3; y = y3;
    } else i++;
  }
  return polys;
}

function rasterize(polys, pad, fill, scale) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const poly of polys)
    for (const [px, py] of poly) {
      minX = Math.min(minX, px); minY = Math.min(minY, py);
      maxX = Math.max(maxX, px); maxY = Math.max(maxY, py);
    }
  const w = Math.ceil((maxX - minX) * scale) + pad * 2;
  const h = Math.ceil((maxY - minY) * scale) + pad * 2;
  const buf = new P.Buf(w, h);
  for (const poly of polys) {
    const pts = poly.map(([px, py]) => [(px - minX) * scale + pad, (py - minY) * scale + pad]);
    let pMinY = Infinity, pMaxY = -Infinity;
    for (const [, py] of pts) { pMinY = Math.min(pMinY, py); pMaxY = Math.max(pMaxY, py); }
    for (let y = Math.max(0, Math.floor(pMinY)); y <= Math.min(h - 1, Math.ceil(pMaxY)); y++) {
      const row = [];
      const yc = y + 0.5;
      for (let a = 0; a < pts.length - 1; a++) {
        const [ax, ay] = pts[a], [bx, by] = pts[a + 1];
        if ((ay <= yc && by > yc) || (by <= yc && ay > yc)) row.push(ax + ((yc - ay) * (bx - ax)) / (by - ay));
      }
      row.sort((p, q) => p - q);
      for (let k = 0; k + 1 < row.length; k += 2) {
        const xa = Math.max(0, Math.ceil(row[k] - 0.5));
        const xb = Math.min(w - 1, Math.floor(row[k + 1] - 0.5));
        for (let x = xa; x <= xb; x++) buf.px[y * w + x] = fill;
      }
    }
  }
  return buf;
}

function coverageMask(src, w, h, threshold) {
  const dst = new P.Buf(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let n = 0, tot = 0;
      const x0 = Math.floor((x / w) * src.w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) / w) * src.w));
      const y0 = Math.floor((y / h) * src.h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) / h) * src.h));
      for (let yy = y0; yy < Math.min(y1, src.h); yy++)
        for (let xx = x0; xx < Math.min(x1, src.w); xx++) {
          tot++;
          if (src.px[yy * src.w + xx] >>> 24) n++;
        }
      if (tot && n / tot >= threshold) dst.px[y * w + x] = 0xffffffff;
    }
  return dst;
}

function flipX(buf) {
  const o = new P.Buf(buf.w, buf.h);
  for (let y = 0; y < buf.h; y++)
    for (let x = 0; x < buf.w; x++) o.px[y * buf.w + (buf.w - 1 - x)] = buf.px[y * buf.w + x];
  return o;
}

function cleanMask(mask) {
  // Removes 1px nubs and fills 1px holes until stable (Codixel silhouette rule).
  const W = mask.w, H = mask.h;
  const cur = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) cur[i] = mask.px[i] >>> 24 ? 1 : 0;
  const g = (a, x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : a[y * W + x]);
  for (let pass = 0; pass < 6; pass++) {
    const next = cur.slice();
    let changed = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const n = g(cur, x - 1, y) + g(cur, x + 1, y) + g(cur, x, y - 1) + g(cur, x, y + 1);
        if (cur[y * W + x] && n <= 1) { next[y * W + x] = 0; changed++; }
        else if (!cur[y * W + x] && n >= 3 && x > 0 && y > 0 && x < W - 1 && y < H - 1) { next[y * W + x] = 1; changed++; }
      }
    cur.set(next);
    if (!changed) break;
  }
  const out = new P.Buf(W, H);
  for (let i = 0; i < W * H; i++) if (cur[i]) out.px[i] = 0xffffffff;
  return out;
}

// ------------------------------------------------------------------ palette

// Codixel hue-shifted ramps (shadows drift cool, highlights warm).
const BODY = P.hueRamp(5, { hue: 206, shift: 46, sat: 0.42, satDrop: 0.3, light: [0.28, 0.82] }); // steel blue
const GLASS = P.hueRamp(4, { hue: 192, shift: 26, sat: 0.62, satDrop: 0.15, light: [0.16, 0.72] }); // cyan glass
const ACCENT = P.hueRamp(3, { hue: 24, shift: 16, sat: 0.86, satDrop: 0.2, light: [0.38, 0.72] }); // orange
const SKID = P.hueRamp(3, { hue: 222, shift: 16, sat: 0.16, satDrop: 0.08, light: [0.14, 0.42] }); // dark neutral
const OUTLINE = [16, 18, 28];

// ------------------------------------------------------------------ build

function buildMask() {
  const svg = fs.readFileSync(REF, "utf8");
  const dList = [...svg.matchAll(/\bd="([^"]*)"/g)].map((m) => m[1]);
  const polys = dList.flatMap((d) => svgPathsToPolygons(d));
  const raw = rasterize(polys, 4, 0xffffffff, 1.0);
  const rb = P.bounds(raw);
  const cropped = P.crop(raw, rb.x, rb.y, rb.w, rb.h);
  const low = cleanMask(coverageMask(cropped, INNER_W, INNER_H, 0.3));
  return flipX(low); // nose points right
}

// Material map on the 56x36 canvas (offset by 1 for the outline pass).
function materialMap(canvasMask) {
  const W = WORLD_W, H = WORLD_H;
  const mat = new Uint8Array(W * H); // 0 none, 1 body, 2 glass, 3 accent, 4 skid
  const at = (x, y) => x >= 0 && y >= 0 && x < W && y < H && canvasMask.px[y * W + x] >>> 24;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!at(x, y)) continue;
      let m = 1;
      // skid gear: the two bottom bands plus the struts and the upturned nose tip above them
      if (y >= 33) m = 4;
      else if (y >= 29 && x >= 34 && x <= 42) m = 4;
      else if (y >= 30 && x >= 44 && x <= 47) m = 4;
      // cabin glass: cockpit windscreen, upper front
      if (y >= 8 && y <= 13 && x >= 39 && x <= 50) m = 2;
      // orange accent: stripe along the tail boom and along the lower flank
      if (m === 1 && y >= 18 && y <= 19 && x >= 22 && x <= 45) m = 3;
      if (m === 1 && y >= 15 && y <= 16 && x >= 4 && x <= 22) m = 3;
      mat[y * W + x] = m;
    }
  return { mat, at };
}

function buildSprite() {
  const low = buildMask();
  const inner = new P.Buf(WORLD_W, WORLD_H);
  for (let y = 0; y < INNER_H; y++)
    for (let x = 0; x < INNER_W; x++) {
      if (low.px[y * INNER_W + x] >>> 24) inner.px[(y + 1) * WORLD_W + x + 1] = 0xffffffff;
    }
  const { mat, at } = materialMap(inner);
  const W = WORLD_W, H = WORLD_H;

  // column top/bottom for the body gradient
  const colTop = new Int16Array(W).fill(-1), colBot = new Int16Array(W).fill(-1);
  for (let x = 0; x < W; x++)
    for (let y = 0; y < H; y++) {
      if (!at(x, y)) continue;
      if (colTop[x] < 0) colTop[x] = y;
      colBot[x] = y;
    }

  const out = new P.Buf(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const m = mat[i];
      if (!m) continue;
      let v = 0;
      if (m === 1) {
        // top-lit vertical gradient with a little left-light bias
        const top = colTop[x], bot = colBot[x];
        const t = bot > top ? (y - top) / (bot - top) : 0.5;
        v = 1.02 - t * 0.95 - (x / W) * 0.1;
        out.px[i] = BODY[P.ditherIndex(v, BODY.length, x, y, 0.35)];
      } else if (m === 2) {
        // glass: dark at the top edge, bright reflection lower-left
        const t = (y - 8) / 6;
        v = 0.15 + t * 0.75 - (x - 39) / 12 * 0.25;
        out.px[i] = GLASS[P.ditherIndex(v, GLASS.length, x, y, 0.3)];
      } else if (m === 3) {
        // accent: flat two-tone band (top row lit, bottom row shaded) — no dither on paint
        const top = y === 15 || y === 18;
        out.px[i] = ACCENT[top ? 2 : 1];
      } else {
        const t = (y - 29) / 6;
        v = 0.9 - t * 0.7;
        out.px[i] = SKID[P.ditherIndex(v, SKID.length, x, y, 0.35)];
      }
    }
  }

  // Rim light: one ramp step on edges facing top-left (Codixel rimLight).
  const bodyOnly = new P.Buf(W, H);
  bodyOnly.px.set(out.px);
  const rim = P.rimLight(bodyOnly, BODY, { dir: [-1, -1], steps: 1 });
  for (let i = 0; i < W * H; i++) if (mat[i] === 1) bodyOnly.px[i] = rim.px[i];

  let finished = P.outline(bodyOnly, OUTLINE);

  // Final silhouette pass: fill 1px crevices with the outline colour and drop
  // single-pixel protrusions so P.edgeCheck reports no nubs, strips or holes.
  const W2 = finished.w, H2 = finished.h;
  const solid = (b, x, y) => x >= 0 && y >= 0 && x < W2 && y < H2 && b.px[y * W2 + x] >>> 24 ? 1 : 0;
  for (let pass = 0; pass < 4; pass++) {
    const b = new P.Buf(W2, H2);
    b.px.set(finished.px);
    let changed = 0;
    for (let y = 0; y < H2; y++)
      for (let x = 0; x < W2; x++) {
        const s = solid(finished, x, y);
        const n = solid(finished, x - 1, y) + solid(finished, x + 1, y) + solid(finished, x, y - 1) + solid(finished, x, y + 1);
        if (s && n <= 1) { b.px[y * W2 + x] = 0; changed++; }
        else if (!s && n >= 3 && x > 0 && y > 0 && x < W2 - 1 && y < H2 - 1) { b.px[y * W2 + x] = P.col(OUTLINE); changed++; }
      }
    finished = b;
    if (!changed) break;
  }
  return { sprite: finished, low, mat };
}

module.exports = { svgPathsToPolygons, rasterize, coverageMask, cleanMask, buildMask, buildSprite, BODY, GLASS, ACCENT, SKID, OUTLINE };

// Rotor mast base in the finished 56x36 sprite (sprite pixels from top-left).
const ANCHOR = { x: 39, y: 8 };
const HITBOX = { x: 4, y: 1, w: 49, h: 34 };

function writeOutputs() {
  fs.mkdirSync(OUT, { recursive: true });
  const { sprite } = buildSprite();
  P.save(sprite, path.join(OUT, "heli-base.png"));
  const manifest = {
    version: 1,
    scale: 3,
    sprites: {
      heli_base: {
        file: "heli-base.png",
        w: sprite.w,
        h: sprite.h,
        anchor: ANCHOR,
        hitbox: HITBOX,
        colors: P.colorCount(sprite).length,
      },
    },
  };
  fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return { sprite, manifest };
}

if (require.main === module) {
  fs.mkdirSync(TMP, { recursive: true });
  const { sprite, manifest } = writeOutputs();
  P.save(sprite.scaled(6), path.join(TMP, "_sprite-6x.png"));
  const ec = P.edgeCheck(sprite);
  console.log("edgeCheck: nubs", ec.nubs.length, "strips", ec.strips.length, "holes", ec.holes.length);
  console.log("colors", P.colorCount(sprite).length);
  console.log("wrote", path.relative(ROOT, path.join(OUT, "heli-base.png")), "and manifest.json", JSON.stringify(manifest));
}
