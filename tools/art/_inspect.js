const P = require("../../third_party/codixel/core/pixel.js");
const fs = require("fs"), path = require("path");
const { rasterize, svgPathsToPolygons, coverageMask } = require("./build-sprites.js");
const svg = fs.readFileSync(path.join(__dirname, "refs/as355-silhouette.svg"), "utf8");
const polys = [...svg.matchAll(/\bd="([^"]*)"/g)].map((m) => m[1]).flatMap((d) => svgPathsToPolygons(d));
const raw = rasterize(polys, 4, 0xffffffff, 1.0);
const rb = P.bounds(raw);
const cropped = P.crop(raw, rb.x, rb.y, rb.w, rb.h);
const W = 54, H = 34;
const m = coverageMask(cropped, W, H, 0.3);
const flip = (b) => { const o = new P.Buf(b.w, b.h); for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) o.px[y * b.w + (b.w - 1 - x)] = b.px[y * b.w + x]; return o; };
const f = flip(m);
const hdr = "   " + Array.from({ length: W }, (_, x) => (x % 10)).join("");
console.log(hdr);
for (let y = 0; y < H; y++) {
  let s = String(y).padStart(2) + " ";
  for (let x = 0; x < W; x++) s += f.px[y * W + x] >>> 24 ? "#" : ".";
  console.log(s);
}
