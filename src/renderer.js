"use strict";

// Increment 4: the Codixel sprite is now driven by the fixed-step flight sim.
// The sim runs in world metres (src/sim/sim.js); the renderer maps world
// metres to device pixels and interpolates between fixed 120 Hz states.

const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
ctx.imageSmoothingEnabled = false;

const CFG = window.HeliConfig;
const { createSim } = window.HeliSim;

const manifestUrl = "../assets/generated/manifest.json";
const view = { manifest: null, entry: null, image: null, K: 1, pxPerM: 1, bounds: null };
let sim = null;
let prev = { x: 0, y: 0 };
let last = 0;
let acc = 0;
let telemetryAt = 0;

function log(...args) {
  console.log("[heli] " + args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("failed to load " + src));
    img.src = src;
  });
}

// World metres <-> device pixels. Sprite scale K device px per sprite px,
// CFG.M_PER_SPRITE_PX metres per sprite px, so K / M_PER_SPRITE_PX device px/m.
function layout() {
  canvas.width = Math.round(window.innerWidth * devicePixelRatio);
  canvas.height = Math.round(window.innerHeight * devicePixelRatio);
  canvas.style.width = window.innerWidth + "px";
  canvas.style.height = window.innerHeight + "px";
  ctx.imageSmoothingEnabled = false;
  if (!view.manifest) return;

  view.K = view.manifest.scale * devicePixelRatio;
  view.pxPerM = view.K / CFG.M_PER_SPRITE_PX;

  const W = canvas.width / view.pxPerM;
  const H = canvas.height / view.pxPerM;
  view.bounds = { minX: 0.35, maxX: Math.max(1.2, W - 0.35), minY: CFG.SKID_DROP, maxY: Math.max(CFG.SKID_DROP + 0.6, H - 0.15) };
  if (sim) {
    sim.setBounds(view.bounds);
    clampTarget();
  }
}

function clampTarget() {
  const b = view.bounds, t = sim.state.target;
  t.x = Math.min(Math.max(t.x, b.minX + 0.4), b.maxX - 0.4);
  t.y = Math.min(Math.max(t.y, b.minY + 0.5), b.maxY - 0.1);
}

async function init() {
  const manifest = await (await fetch(manifestUrl)).json();
  const entry = manifest.sprites.heli_base;
  const image = await loadImage("../assets/generated/" + entry.file);
  view.manifest = manifest;
  view.entry = entry;
  view.image = image;
  layout();

  // Start resting on the taskbar (ground = bottom of the work area).
  const b = view.bounds;
  sim = createSim({
    bounds: b,
    x: (b.minX + b.maxX) / 2,
    y: CFG.SKID_DROP,
  });
  sim.setTarget((b.minX + b.maxX) / 2, (b.minY + b.maxY) * 0.55);
  prev = { x: sim.state.x, y: sim.state.y };

  last = performance.now();
  requestAnimationFrame(frame);
}

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  acc += dt;
  let steps = 0;
  while (acc >= CFG.DT && steps < 24) {
    prev.x = sim.state.x;
    prev.y = sim.state.y;
    sim.step();
    acc -= CFG.DT;
    steps++;
  }
  if (steps === 24) acc = 0;

  draw(acc / CFG.DT);

  if (now - telemetryAt > 1000) {
    telemetryAt = now;
    const s = sim.state;
    log({
      t: +s.t.toFixed(1),
      x: +s.x.toFixed(2),
      y: +s.y.toFixed(2),
      vx: +s.vx.toFixed(2),
      vy: +s.vy.toFixed(2),
      tiltDeg: +((s.theta * 180) / Math.PI).toFixed(1),
      omega: +s.omega.toFixed(1),
      u: +s.u.toFixed(2),
      grounded: s.grounded,
    });
  }
  requestAnimationFrame(frame);
}

function draw(alpha) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!view.entry) return;
  const K = view.K, pxPerM = view.pxPerM, e = view.entry;
  const x = prev.x + (sim.state.x - prev.x) * alpha;
  const y = prev.y + (sim.state.y - prev.y) * alpha;
  // Sprite anchor (rotor mast base) lands on the world point.
  const dx = Math.round(x * pxPerM - e.anchor.x * K);
  const dy = Math.round(canvas.height - y * pxPerM - e.anchor.y * K);
  ctx.drawImage(view.image, 0, 0, e.w, e.h, dx, dy, e.w * K, e.h * K);
}

window.addEventListener("resize", layout);
init().catch((err) => log("init failed: " + (err && err.message ? err.message : String(err))));
