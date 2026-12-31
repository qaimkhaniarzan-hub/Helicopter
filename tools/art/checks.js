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

function checkSprite(name, entry) {
  console.log(name);
  const file = path.join(OUT, entry.file);
  if (!fs.existsSync(file)) return bad("missing file " + entry.file);
  const buf = P.load(file);
  if (buf.w !== entry.w || buf.h !== entry.h) bad(`size ${buf.w}x${buf.h} != manifest ${entry.w}x${entry.h}`);
  else ok(`size ${buf.w}x${buf.h}`);

  const cc = P.colorCount(buf);
  if (cc.length < 8 || cc.length > 24) bad(`color count ${cc.length} outside 8..24`);
  else ok(`colors ${cc.length}`);
  const top = cc[0].share;
  if (top > 0.5) bad(`dominant color covers ${(top * 100).toFixed(0)}% of sprite`);
  else ok(`top color share ${(top * 100).toFixed(0)}%`);

  const ec = P.edgeCheck(buf);
  if (ec.nubs.length || ec.strips.length || ec.holes.length)
    bad(`edgeCheck nubs=${JSON.stringify(ec.nubs)} strips=${JSON.stringify(ec.strips)} holes=${JSON.stringify(ec.holes)}`);
  else ok("edgeCheck clean");

  const a = entry.anchor, h = entry.hitbox;
  if (!(a && a.x >= 0 && a.y >= 0 && a.x < buf.w && a.y < buf.h)) bad("anchor outside sprite");
  else ok(`anchor ${a.x},${a.y}`);
  if (!(h && h.x >= 0 && h.y >= 0 && h.x + h.w <= buf.w && h.y + h.h <= buf.h)) bad("hitbox outside sprite");
  else ok(`hitbox ${h.x},${h.y} ${h.w}x${h.h}`);
}

const manifestPath = path.join(OUT, "manifest.json");
if (!fs.existsSync(manifestPath)) {
  console.error("missing assets/generated/manifest.json — run the build scripts first");
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
if (manifest.version !== 1) bad("manifest version must be 1");
for (const [name, entry] of Object.entries(manifest.sprites || {})) checkSprite(name, entry);

if (errors.length) {
  console.log(`\n${errors.length} check(s) failed`);
  process.exit(1);
}
console.log("\nall art checks passed");
