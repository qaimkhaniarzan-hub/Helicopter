"use strict";

// Increment 5: hand-free overlay helicopter.
// The fixed-step sim + behaviour state machine run in world metres; the
// renderer maps metres to device pixels, interpolates between 120 Hz states
// and draws the Codixel tilt-ladder body, RPM-driven rotor frames and shadow.

const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
ctx.imageSmoothingEnabled = false;

const CFG = window.HeliConfig;
const { createSim } = window.HeliSim;
const { createBehaviour } = window.HeliBehaviour;

const manifestUrl = "../assets/generated/manifest.json";
const spinAssetUrl = (file) => "../assets/generated/" + file;

const ROTOR_STOP = 0.6; // rad/s below which the drooped rest frame is used
const BLUR_START = 10; // rad/s where the blur disc starts fading in
const BLUR_END = 22; // rad/s where the rotor is fully the blur disc
const BLUR_ALPHA = 0.92;
const HEADING_VX = 0.35; // m/s sideways speed needed to turn the nose around
const SHADOW_ALT = 3.2; // m above the skid line for full shadow fade

const view = {
  K: 1,
  pxPerM: 1,
  bounds: null,
  tilt: null,
  blurTilt: null,
  rotor: null,
  shadow: null,
};

let sim = null;
let behaviour = null;
let last = 0;
let acc = 0;
let telemetryAt = 0;
let rotorPhase = 0;
let heading = 1;
let prev = { x: 0, y: 0, theta: 0, omega: 0 };

function log(...args) {
  console.log("[heli] " + args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
}

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("failed to load " + src));
    img.src = src;
  });
}

async function loadSpriteSet(meta) {
  const imgs = new Map();
  const keys = Object.keys(meta.frames);
  await Promise.all(
    keys.map(async (k) => {
      imgs.set(k, await loadImage(spinAssetUrl(meta.frames[k])));
    })
  );
  return { w: meta.w, h: meta.h, pivot: meta.pivot, step: meta.step, max: meta.max, imgs };
}

async function loadAssets(manifest) {
  const S = manifest.sprites;
  const r = S.rotor;
  const [tilt, blurTilt, rest, blur, shadow, ...slow] = await Promise.all([
    loadSpriteSet(S.heli_tilt),
    loadSpriteSet(S.rotor_blur_tilt),
    loadImage(spinAssetUrl(r.frames.rest)),
    loadImage(spinAssetUrl(r.frames.blur)),
    loadImage(spinAssetUrl(S.shadow.file)),
    ...r.frames.slow.map((f) => loadImage(spinAssetUrl(f))),
  ]);
  return {
    tilt,
    blurTilt,
    rotor: {
      w: r.w,
      h: r.h,
      pivot: r.pivot,
      hubInBody: r.hubInBody,
      rest,
      blur,
      slow,
    },
    shadow: { w: S.shadow.w, h: S.shadow.h, img: shadow },
  };
}

function applyLoaded(assets) {
  view.tilt = assets.tilt;
  view.blurTilt = assets.blurTilt;
  view.rotor = assets.rotor;
  view.shadow = assets.shadow;
}

// World metres <-> device pixels. K = device px per sprite px; 0.02 m per
// sprite px gives pxPerM = K / M_PER_SPRITE_PX device px per metre.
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
  view.bounds = {
    minX: 0.35,
    maxX: Math.max(1.2, W - 0.35),
    minY: CFG.SKID_DROP,
    maxY: Math.max(CFG.SKID_DROP + 0.6, H - 0.15),
  };
  if (sim) {
    sim.setBounds(view.bounds);
    if (behaviour) behaviour.onBoundsChanged();
  }
}

async function init() {
  const manifest = await (await fetch(manifestUrl)).json();
  const assets = await loadAssets(manifest);
  view.manifest = manifest;
  applyLoaded(assets);
  layout();

  const b = view.bounds;
  sim = createSim({
    bounds: b,
    x: (b.minX + b.maxX) / 2,
    y: CFG.SKID_DROP,
    auto: false,
  });
  const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  behaviour = createBehaviour(sim, { seed });
  prev = { x: sim.state.x, y: sim.state.y, theta: sim.state.theta, omega: sim.state.omega };
  log({ scaled: manifest.scale, K: view.K, pxPerM: +view.pxPerM.toFixed(2), bounds: b, seed });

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
    prev.theta = sim.state.theta;
    prev.omega = sim.state.omega;
    behaviour.update(CFG.DT);
    sim.step(CFG.DT);
    acc -= CFG.DT;
    steps++;
  }
  if (steps === 24) acc = 0;

  // Heading follows sustained horizontal motion; the sprite art faces right.
  if (sim.state.vx > HEADING_VX) heading = 1;
  else if (sim.state.vx < -HEADING_VX) heading = -1;

  const alpha = acc / CFG.DT;
  const ix = prev.x + (sim.state.x - prev.x) * alpha;
  const iy = prev.y + (sim.state.y - prev.y) * alpha;
  const itheta = prev.theta + (sim.state.theta - prev.theta) * alpha;
  const iomega = prev.omega + (sim.state.omega - prev.omega) * alpha;

  // Visual rotor phase integrates rotor speed (two-blade disc repeats every pi,
  // so the slow frames are picked from |cos(phase)|).
  rotorPhase = (rotorPhase + iomega * dt) % (Math.PI * 2);

  draw(ix, iy, itheta, iomega);

  if (now - telemetryAt > 1000) {
    telemetryAt = now;
    const s = sim.state;
    const bs = behaviour.state;
    log({
      t: +s.t.toFixed(1),
      mode: bs.mode,
      x: +s.x.toFixed(2),
      y: +s.y.toFixed(2),
      vx: +s.vx.toFixed(2),
      vy: +s.vy.toFixed(2),
      tiltDeg: +((s.theta * 180) / Math.PI).toFixed(1),
      omega: +s.omega.toFixed(1),
      u: +s.u.toFixed(2),
      grounded: s.grounded,
      heading,
      leg: bs.leg,
      target: [+bs.targetX.toFixed(2), +bs.targetY.toFixed(2)],
    });
  }
  requestAnimationFrame(frame);
}

function tiltFrameDeg(thetaRad) {
  const max = view.tilt.max;
  const step = view.tilt.step;
  // Flipped flight uses the mirrored tilt: nose-down left = negative mirrored deg.
  const deg = (thetaRad * heading * 180) / Math.PI;
  return clamp(Math.round(deg / step) * step, -max, max);
}

function rotorSlowIndex(omega) {
  // |cos| of the blade azimuth picks the foreshortened frames 1, .87, .5, 0.
  const c = Math.abs(Math.cos(rotorPhase));
  if (c > 0.93) return 0;
  if (c > 0.68) return 1;
  if (c > 0.25) return 2;
  return 3;
}

function drawShadow(x, y) {
  const sh = view.shadow;
  const alt = clamp((y - CFG.SKID_DROP) / SHADOW_ALT, 0, 1);
  const alpha = 0.92 - 0.42 * alt;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(Math.round(x * view.pxPerM), canvas.height);
  ctx.scale(view.K, view.K);
  ctx.drawImage(sh.img, -sh.w / 2, -sh.h / 2, sh.w, sh.h);
  ctx.restore();
}

function draw(ix, iy, itheta, iomega) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!view.tilt) return;

  const K = view.K;
  const ax = Math.round(ix * view.pxPerM);
  const ay = Math.round(canvas.height - iy * view.pxPerM);

  drawShadow(ix, iy);

  const deg = tiltFrameDeg(itheta);
  const tiltFrame = view.tilt.imgs.get(String(deg));
  const blurFrame = view.blurTilt.imgs.get(String(deg));
  if (!tiltFrame) return;

  const blurMix = clamp((iomega - BLUR_START) / (BLUR_END - BLUR_START), 0, 1);
  const rotating = iomega >= ROTOR_STOP;

  // Body + rotor share one anchor-pivoted transform; heading -1 mirrors it.
  ctx.save();
  ctx.translate(ax, ay);
  ctx.scale(heading * K, K);

  const t = view.tilt;
  ctx.drawImage(tiltFrame, -t.pivot.x, -t.pivot.y, t.w, t.h);

  // In anchor-relative coordinates the body top-left is (-anchor) and the
  // rotor top-left is body top-left + hubInBody - rotorPivot = (-22, -6).
  const anchor = view.manifest.sprites.heli_body.anchor;
  const r = view.rotor;
  const rdx = -anchor.x + r.hubInBody.x - r.pivot.x;
  const rdy = -anchor.y + r.hubInBody.y - r.pivot.y;
  if (!rotating) {
    ctx.drawImage(r.rest, rdx, rdy, r.w, r.h);
  } else {
    const slowAlpha = 1 - blurMix;
    if (slowAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = slowAlpha;
      ctx.drawImage(r.slow[rotorSlowIndex(iomega)], rdx, rdy, r.w, r.h);
      ctx.restore();
    }
    if (blurMix > 0.01 && blurFrame) {
      ctx.save();
      ctx.globalAlpha = blurMix * BLUR_ALPHA;
      // Pre-rotated blur frame shares the tilt canvas pivot and size.
      ctx.drawImage(blurFrame, -view.blurTilt.pivot.x, -view.blurTilt.pivot.y, view.blurTilt.w, view.blurTilt.h);
      ctx.restore();
    }
  }
  ctx.restore();
}

window.addEventListener("resize", layout);
init().catch((err) => log("init failed: " + (err && err.message ? err.message : String(err))));
