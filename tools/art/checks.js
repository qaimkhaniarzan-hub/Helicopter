"use strict";

// Validates assets/generated/manifest.json and every generated PNG against the
// docs/STYLE.md rules using Codixel checks. Run: node tools/art/checks.js
// Exits non-zero on any failure.

const fs = require("node:fs");
const path = require("node:path");
const P = require("../../third_party/codixel/core/pixel.js");

const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(ROOT, "assets", "generated");

const errors = [];
const ok = (msg) => console.log("  ok   " + msg);
const bad = (msg) => { console.log("  FAIL " + msg); errors.push(msg); };

function checkFile(name, file, w, h) {
  const p = path.join(OUT, file);
  if (!fs.existsSync(p)) return bad(`missing file ${file}`);
  const buf = P.load(p);
  if (buf.w !== w || buf.h !== h) return bad(`${file}: size ${buf.w}x${buf.h} != ${w}x${h}`);
  const b = P.bounds(buf);
  if (!b) return bad(`${file}: empty`);
  ok(`${name}: ${file} ${buf.w}x${buf.h}`);
  return buf;
}

function checkSprite(name, entry) {
  console.log(name);
  const buf = checkFile(name, entry.file, entry.w, entry.h);
  if (!buf) return;

  const cc = P.colorCount(buf);
  if (cc.length < 8 || cc.length > 24) bad(`color count ${cc.length} outside 8..24`);
  else ok(`colors ${cc.length}`);
  const top = cc[0].share;
  if (top > 0.5) bad(`dominant color covers ${(top * 100).toFixed(0)}% of sprite`);
  else ok(`top color share ${(top * 100).toFixed(0)}%`);

  const ec = P.edgeCheck(buf);
  if (ec.nubs.length || ec.strips.length || ec.holes.length)
    bad(`edgeCheck nubs=${ec.nubs.length} strips=${ec.strips.length} holes=${ec.holes.length}`);
  else ok("edgeCheck clean");

  const a = entry.anchor, h = entry.hitbox;
  if (!(a && a.x >= 0 && a.y >= 0 && a.x < buf.w && a.y < buf.h)) bad("anchor outside sprite");
  else ok(`anchor ${a.x},${a.y}`);
  if (!(h && h.x >= 0 && h.y >= 0 && h.x + h.w <= buf.w && h.y + h.h <= buf.h)) bad("hitbox outside sprite");
  else ok(`hitbox ${h.x},${h.y} ${h.w}x${h.h}`);
}

function checkFrames(name, entry) {
  console.log(name);
  const p = entry.pivot;
  if (!(p && p.x >= 0 && p.y >= 0 && p.x < entry.w && p.y < entry.h)) bad("pivot outside frame");
  else ok(`pivot ${p.x},${p.y}`);
  let files = [];
  if (typeof entry.frames === "string") files = [entry.frames];
  else if (Array.isArray(entry.frames)) files = entry.frames.flat(Infinity);
  else if (entry.frames && typeof entry.frames === "object") files = Object.values(entry.frames).flat(Infinity);
  if (entry.file) files.unshift(entry.file);
  if (!files.length) return bad("no frames listed");
  let good = 0;
  let clear = 0, semi = 0;
  for (const f of files) {
    const buf = checkFile(name, f, entry.w, entry.h);
    if (buf) {
      good++;
      // FX frames are RGBA overlays: count clear and semi-transparent pixels.
      for (let i = 0; i < buf.px.length; i++) {
        const a = buf.px[i] >>> 24;
        if (a === 0) clear++;
        else if (a < 255) semi++;
      }
    }
  }
  ok(`${good}/${files.length} frames valid`);
  if (entry.translucent) {
    if (!clear || !semi) bad(`translucent frames need clear and semi-transparent pixels (clear=${clear} semi=${semi})`);
    else ok(`translucent: ${semi} semi-transparent px, ${clear} clear px`);
  }
}

const manifestPath = path.join(OUT, "manifest.json");
if (!fs.existsSync(manifestPath)) {
  console.error("missing assets/generated/manifest.json — run the build scripts first");
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
if (manifest.version !== 1) bad("manifest version must be 1");
for (const [name, entry] of Object.entries(manifest.sprites || {})) {
  if (entry.file && entry.anchor && entry.hitbox) checkSprite(name, entry);
  else if (entry.frames || entry.pivot) checkFrames(name, entry);
  else if (entry.file) {
    console.log(name);
    checkFile(name, entry.file, entry.w, entry.h);
    if (entry.at2x) checkFile(name + " @2x", entry.at2x, entry.w * 2, entry.h * 2);
  }
  else bad(`${name}: unrecognised manifest entry`);
}

if (errors.length) {
  console.log(`\n${errors.length} check(s) failed`);
  process.exit(1);
}
console.log("\nall art checks passed");
