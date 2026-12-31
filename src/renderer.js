"use strict";

// HeliDesk overlay renderer.
// - Fixed-step sim + behaviour state machine run in world metres (120 Hz);
//   the renderer maps metres to device pixels, interpolates between states
//   and draws the Codixel tilt-ladder body, RPM-driven rotor and shadow.
// - Increment 6: pixel hit-testing drives click-through toggling (via the
//   preload bridge), drag-grab uses a spring-damper follow with tilt, the
//   tray's pause/resume freezes or resumes the simulation, and the tray's
//   "Pilot with arrow keys" hands manual control to the keyboard until Esc,
//   a click away, or toggling it off (then the autopilot resumes from here).
// - Increment 7: skid gear compression on touchdown (a small visual spring on
//   the body sprite driven by thrust and sink speed), a rotor-wash dust ring
//   on the ground and softened exhaust smoke puffs, all from Codixel frames.
// - Increment 8: engine-out autorotation (tray / Ctrl+Alt+E cuts the engine;
//   the autopilot or the arrow-key pilot glides down and flares), a spinning
//   tail rotor overlay and optional synthesized sound effects.

const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
ctx.imageSmoothingEnabled = false;

const CFG = window.HeliConfig;
const { createSim } = window.HeliSim;
const { createBehaviour } = window.HeliBehaviour;
const api = window.heli || null;
const sfx = window.HeliSfx ? window.HeliSfx.createSfx() : null; // synthesized, off by default

const manifestUrl = "../assets/generated/manifest.json";
const spinAssetUrl = (file) => "../assets/generated/" + file;

const ROTOR_STOP = 0.6; // rad/s below which the drooped rest frame is used
const BLUR_START = 10; // rad/s where the blur disc starts fading in
const BLUR_END = 22; // rad/s where the rotor is fully the blur disc
const BLUR_ALPHA = 0.92;
// Tail rotor: turns TAIL_RATIO times faster than the main rotor and smears
// into its blur disc earlier because of it.
const TAIL_RATIO = 5.0;
const TAIL_BLUR_START = 5; // main-rotor rad/s where the tail blur starts
const TAIL_BLUR_END = 14; // main-rotor rad/s where the tail is fully blurred
const TAIL_BLUR_ALPHA = 0.94;
const HEADING_VX = 0.35; // m/s sideways speed needed to turn the nose around
const SHADOW_ALT = 3.2; // m above the skid line for full shadow fade
const PILOT_ARM_MS = 700; // ignore window blur this long after entering pilot mode
const FX = CFG.FX; // visual effects tuning (skid sag, dust ring, exhaust smoke)

// Arrow keys (plus WASD) in pilot mode.
const PILOT_KEYS = {
  ArrowLeft: "left",
  KeyA: "left",
  ArrowRight: "right",
  KeyD: "right",
  ArrowUp: "up",
  KeyW: "up",
  ArrowDown: "down",
  KeyS: "down",
};

const view = {
  K: 1,
  pxPerM: 1,
  bounds: null,
  tilt: null,
  blurTilt: null,
  rotor: null,
  tail: null,
  shadow: null,
  smoke: null,
  dust: null,
};

let sim = null;
let behaviour = null;
let last = 0;
let acc = 0;
let telemetryAt = 0;
let rotorPhase = 0;
let tailPhase = 0;
let heading = 1;
let paused = false;
let hovered = false;
let lastDraw = null;

// cur = latest fixed-step state, prev = state before it (for interpolation).
let prev = { x: 0, y: 0, theta: 0, omega: 0 };
let cur = { x: 0, y: 0, theta: 0, omega: 0 };

const pointer = { clientX: 0, clientY: 0, inside: false };
const grab = {
  held: false,
  pos: { x: 0, y: 0 },
  vel: { x: 0, y: 0 },
  theta: 0,
  offX: 0,
  offY: 0,
};
const pilot = {
  on: false,
  left: false,
  right: false,
  up: false,
  down: false,
  armAt: 0, // performance.now() after which losing focus exits pilot mode
};

// Visual effects state (renderer only, never read by the sim).
const gear = { comp: 0, vel: 0 }; // skid suspension: compression in sprite px, px/s
const dust = { playing: false, t: 0, dur: 1, strength: 0 }; // rotor-wash ground ring
const smoke = { parts: [], emitAcc: 0 }; // exhaust puff trail
let wasGrounded = false;
let airVy = 0; // last vertical speed while airborne, for the touchdown kick
let engineFlag = false; // last engineOut state mirrored to the tray checkbox
let soundOn = false; // tray "Sound effects" toggle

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

// Alpha bitmask for pixel-accurate hit-testing of a loaded frame.
function buildMask(img, w, h, alphaMin) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 0, 0, w, h);
  const data = g.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] >= alphaMin) mask[i] = 1;
  return { w, h, mask };
}

async function loadSpriteSet(meta, alphaMin) {
  const imgs = new Map();
  const masks = new Map();
  const keys = Object.keys(meta.frames);
  await Promise.all(
    keys.map(async (k) => {
      const img = await loadImage(spinAssetUrl(meta.frames[k]));
      imgs.set(k, img);
      try {
        masks.set(k, buildMask(img, meta.w, meta.h, alphaMin));
      } catch (err) {
        log("mask failed for " + meta.frames[k] + ": " + (err && err.message ? err.message : String(err)));
      }
    })
  );
  return { w: meta.w, h: meta.h, pivot: meta.pivot, step: meta.step, max: meta.max, imgs, masks };
}

// Plain frame-list sprite (no masks): used for the FX layers.
async function loadFrameList(meta) {
  const imgs = await Promise.all(meta.frames.map((f) => loadImage(spinAssetUrl(f))));
  const pivot = meta.pivot || { x: Math.floor(meta.w / 2), y: Math.floor(meta.h / 2) };
  return { w: meta.w, h: meta.h, pivot, imgs };
}

async function loadAssets(manifest) {
  const S = manifest.sprites;
  const r = S.rotor;
  const tr = S.tail_rotor;
  const [tilt, blurTilt, rest, blur, shadow, smokeSet, dustSet, ...restImages] = await Promise.all([
    loadSpriteSet(S.heli_tilt, 128),
    loadSpriteSet(S.rotor_blur_tilt, 16),
    loadImage(spinAssetUrl(r.frames.rest)),
    loadImage(spinAssetUrl(r.frames.blur)),
    loadImage(spinAssetUrl(S.shadow.file)),
    loadFrameList(S.smoke),
    loadFrameList(S.dust_ring),
    ...r.frames.slow.map((f) => loadImage(spinAssetUrl(f))),
    ...tr.frames.slow.map((f) => loadImage(spinAssetUrl(f))),
    loadImage(spinAssetUrl(tr.frames.rest)),
    loadImage(spinAssetUrl(tr.frames.blur)),
  ]);
  const slow = restImages.slice(0, r.frames.slow.length);
  const tailSlow = restImages.slice(r.frames.slow.length, r.frames.slow.length + tr.frames.slow.length);
  const tailRest = restImages[r.frames.slow.length + tr.frames.slow.length];
  const tailBlur = restImages[r.frames.slow.length + tr.frames.slow.length + 1];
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
    tail: {
      w: tr.w,
      h: tr.h,
      pivot: tr.pivot,
      hubInBody: tr.hubInBody,
      rest: tailRest,
      blur: tailBlur,
      slow: tailSlow,
    },
    shadow: { w: S.shadow.w, h: S.shadow.h, img: shadow },
    smokeSet,
    dustSet,
  };
}

function applyLoaded(assets) {
  view.tilt = assets.tilt;
  view.blurTilt = assets.blurTilt;
  view.rotor = assets.rotor;
  view.tail = assets.tail;
  view.shadow = assets.shadow;
  view.smoke = assets.smokeSet;
  view.dust = assets.dustSet;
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
  cur = { x: sim.state.x, y: sim.state.y, theta: sim.state.theta, omega: sim.state.omega };
  prev = { ...cur };
  log({
    scaled: manifest.scale,
    K: view.K,
    pxPerM: +view.pxPerM.toFixed(2),
    bounds: b,
    seed,
    masks: { tilt: view.tilt.masks.size, blur: view.blurTilt.masks.size },
  });

  if (api) api.rendererReady();
  last = performance.now();
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- hit testing

function testMask(m, ix, iy, pad) {
  if (!m) return false;
  for (let oy = -pad; oy <= pad; oy++) {
    for (let ox = -pad; ox <= pad; ox++) {
      if (ox * ox + oy * oy > pad * pad + pad) continue;
      const x = ix + ox, y = iy + oy;
      if (x >= 0 && y >= 0 && x < m.w && y < m.h && m.mask[y * m.w + x]) return true;
    }
  }
  return false;
}

function hitTest(clientX, clientY) {
  if (!lastDraw || !lastDraw.bodyMask) return false;
  const dpr = devicePixelRatio;
  const dx = clientX * dpr - lastDraw.ax;
  const dy = clientY * dpr - lastDraw.ay;
  const fx = (dx / lastDraw.K) * lastDraw.heading + lastDraw.pivot.x;
  const fy = dy / lastDraw.K + lastDraw.pivot.y;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  if (testMask(lastDraw.bodyMask, ix, iy, CFG.GRAB.hitPad)) return true;
  if (lastDraw.rotating && testMask(lastDraw.blurMask, ix, iy, 1)) return true;
  return false;
}

function setHover(next) {
  next = !!next && !paused;
  if (next === hovered) return;
  hovered = next;
  if (api) api.setInteractive(next || grab.held);
  document.body.style.cursor = grab.held ? "grabbing" : next ? "grab" : "default";
  log({ event: next ? "hover-enter" : "hover-leave", cx: Math.round(pointer.clientX), cy: Math.round(pointer.clientY) });
}

// ----------------------------------------------------------- pointer + spring

function pointerWorld(clientX, clientY) {
  const dpr = devicePixelRatio;
  return {
    x: (clientX * dpr) / view.pxPerM,
    y: (canvas.height - clientY * dpr) / view.pxPerM,
  };
}

function startGrab(clientX, clientY) {
  const w = pointerWorld(clientX, clientY);
  grab.held = true;
  grab.pos.x = cur.x;
  grab.pos.y = cur.y;
  grab.vel.x = 0;
  grab.vel.y = 0;
  grab.theta = cur.theta;
  // Carry the point that was clicked (no jump on mousedown).
  grab.offX = w.x - cur.x;
  grab.offY = w.y - cur.y;
  // Keep the rotor powered while it is being carried.
  sim.state.omega = CFG.OMEGA_HOVER;
  sim.state.omegaCmd = CFG.OMEGA_HOVER;
  sim.state.governor = true;
  sim.state.u = 1;
  sim.state.uCmd = 1;
  sim.state.thrust = CFG.MASS * CFG.GRAVITY;
  prev = { ...cur };
  if (api) api.setInteractive(true);
  document.body.style.cursor = "grabbing";
  log({
    event: "grab-start",
    x: +grab.pos.x.toFixed(2),
    y: +grab.pos.y.toFixed(2),
    ox: +grab.offX.toFixed(2),
    oy: +grab.offY.toFixed(2),
  });
}

function stepGrab(dt) {
  const b = view.bounds, G = CFG.GRAB;
  const w = pointerWorld(pointer.clientX, pointer.clientY);
  const tx = clamp(w.x - grab.offX, b.minX, b.maxX);
  const ty = clamp(w.y - grab.offY, b.minY, b.maxY);
  const ax = G.stiffness * (tx - grab.pos.x) - G.damping * grab.vel.x;
  const ay = G.stiffness * (ty - grab.pos.y) - G.damping * grab.vel.y;
  grab.vel.x += ax * dt;
  grab.vel.y += ay * dt;
  grab.pos.x += grab.vel.x * dt;
  grab.pos.y += grab.vel.y * dt;

  if (grab.pos.x < b.minX) { grab.pos.x = b.minX; if (grab.vel.x < 0) grab.vel.x = 0; }
  if (grab.pos.x > b.maxX) { grab.pos.x = b.maxX; if (grab.vel.x > 0) grab.vel.x = 0; }
  if (grab.pos.y > b.maxY) { grab.pos.y = b.maxY; if (grab.vel.y > 0) grab.vel.y = 0; }
  if (grab.pos.y < b.minY) {
    grab.pos.y = b.minY;
    if (grab.vel.y < 0) grab.vel.y = 0;
    grab.vel.x *= Math.exp(-dt * G.groundFriction);
  }

  // Tilt follows the spring's horizontal acceleration like the autopilot's
  // thrust-vector demand, with the same attitude lag.
  const tiltTarget = clamp(
    Math.atan2(-ax, CFG.GRAVITY + Math.max(ay, 0)),
    -CFG.MAX_TILT,
    CFG.MAX_TILT
  );
  grab.theta += (tiltTarget - grab.theta) * (1 - Math.exp(-dt / CFG.TAU_TILT));

  cur.x = grab.pos.x;
  cur.y = grab.pos.y;
  cur.theta = grab.theta;
  cur.omega = CFG.OMEGA_HOVER;
}

function endGrab() {
  if (!grab.held) return;
  grab.held = false;
  const s = sim.state, b = view.bounds, G = CFG.GRAB;
  const x = clamp(grab.pos.x, b.minX, b.maxX);
  const y = clamp(grab.pos.y, b.minY, b.maxY);
  const vx = clamp(grab.vel.x * G.releaseVelScale, -G.maxReleaseVx, G.maxReleaseVx);
  const vy = clamp(grab.vel.y * G.releaseVelScale, -G.maxReleaseVy, G.maxReleaseVy);

  s.x = x;
  s.y = y;
  s.vx = vx;
  s.vy = vy;
  s.theta = clamp(grab.theta, -CFG.MAX_TILT, CFG.MAX_TILT);
  s.thetaCmd = s.theta;
  s.omega = CFG.OMEGA_HOVER;
  s.omegaCmd = CFG.OMEGA_HOVER;
  s.governor = true;
  s.u = 1;
  s.uCmd = 1;
  s.thrust = CFG.MASS * CFG.GRAVITY;
  s.grounded = y <= b.minY + 1e-9 && vy <= 0.01;
  s.auto = false;
  wasGrounded = s.grounded;
  airVy = s.vy;

  behaviour.resumeFromGrab();
  cur = { x: s.x, y: s.y, theta: s.theta, omega: s.omega };
  prev = { ...cur };
  acc = 0;
  log({
    event: "grab-end",
    mode: behaviour.state.mode,
    x: +x.toFixed(2),
    y: +y.toFixed(2),
    vx: +vx.toFixed(2),
    vy: +vy.toFixed(2),
  });

  const stillOver = !paused && hitTest(pointer.clientX, pointer.clientY);
  hovered = false;
  if (stillOver) {
    hovered = true;
    if (api) api.setInteractive(true);
    document.body.style.cursor = "grab";
    log({ event: "hover-enter" });
  } else {
    if (api) api.setInteractive(false);
    document.body.style.cursor = "default";
    log({ event: "hover-leave" });
  }
}

function onMouseMove(e) {
  pointer.clientX = e.clientX;
  pointer.clientY = e.clientY;
  pointer.inside = true;
  if (paused || pilot.on) {
    setHover(false);
    return;
  }
  if (grab.held) {
    setHover(true);
    return;
  }
  setHover(hitTest(e.clientX, e.clientY));
}

function onMouseDown(e) {
  if (e.button !== 0 || paused || grab.held || pilot.on) return;
  pointer.clientX = e.clientX;
  pointer.clientY = e.clientY;
  if (!hitTest(e.clientX, e.clientY)) {
    setHover(false);
    return;
  }
  startGrab(e.clientX, e.clientY);
  e.preventDefault();
}

function onMouseUp(e) {
  if (e.button === 0 && grab.held) {
    endGrab();
    e.preventDefault();
  }
}

function onMouseLeave() {
  pointer.inside = false;
  if (!grab.held) setHover(false);
}

function onPause(next) {
  next = !!next;
  if (next === paused) return;
  paused = next;
  if (paused) {
    if (grab.held) endGrab();
    if (pilot.on) finishPilot();
    setHover(false);
    acc = 0;
    prev = { ...cur };
    log({ event: "paused" });
  } else {
    last = performance.now();
    acc = 0;
    log({ event: "resumed" });
  }
}

// -------------------------------------------------------------- pilot (keys)

// Tray "Pilot with arrow keys": main makes the overlay focusable and focused,
// then sends heli:pilot true. Left/right bank, up/down collective; the sim
// itself flies the manual control law (sim.pilot) with the governor on, so
// a parked helicopter spools up and lifts into a hover before the first key.
function enterPilot() {
  if (pilot.on) return;
  if (grab.held) endGrab();
  pilot.on = true;
  pilot.left = pilot.right = pilot.up = pilot.down = false;
  pilot.armAt = performance.now() + PILOT_ARM_MS;
  // If focus never arrives (e.g. the tray menu kept it), hand back instead of
  // sitting in pilot mode where no key can reach us.
  setTimeout(() => {
    if (pilot.on && !document.hasFocus()) requestExitPilot("no-focus");
  }, PILOT_ARM_MS + 150);
  setHover(false);
  document.body.style.cursor = "default";
  sim.state.auto = false;
  if (!sim.state.engineOut) sim.setGovernor(true);
  prev = { ...cur };
  acc = 0;
  log({ event: "pilot-start", mode: behaviour.state.mode, engineOut: sim.state.engineOut, x: +cur.x.toFixed(2), y: +cur.y.toFixed(2) });
}

// Hand control back to the autonomous state machine from wherever the craft
// is now: airborne -> stabilise via takeoff then keep cruising, on/near the
// pad and slow -> settle and run the normal landing then spindown.
function finishPilot() {
  if (!pilot.on) return;
  pilot.on = false;
  pilot.left = pilot.right = pilot.up = pilot.down = false;
  const s = sim.state;
  s.auto = false;
  behaviour.resumeFromGrab();
  cur = { x: s.x, y: s.y, theta: s.theta, omega: s.omega };
  prev = { ...cur };
  acc = 0;
  log({
    event: "pilot-end",
    mode: behaviour.state.mode,
    x: +s.x.toFixed(2),
    y: +s.y.toFixed(2),
    vx: +s.vx.toFixed(2),
    vy: +s.vy.toFixed(2),
  });
}

function requestExitPilot(reason) {
  if (!pilot.on) return;
  log({ event: "pilot-exit-request", reason });
  // Hand back locally first (idempotent), then ask main to release focus and
  // untick the tray item; main's reply heli:pilot false finds pilot already off.
  finishPilot();
  if (api) api.exitPilot();
}

function onPilot(next) {
  if (next) enterPilot();
  else finishPilot();
}

// Tray / Ctrl+Alt+E: engine failure demo. The sim's autorotation physics take
// over from here: the behaviour flies glide/flare/touchdown when the autopilot
// is in command, or the arrow-key pilot flies the same glide and flare by hand.
function onEngineOut(next) {
  if (!sim) return;
  next = !!next;
  engineFlag = next;
  sim.setEngineOut(next);
  if (sfx) {
    if (next) sfx.engineCut();
    else sfx.relight();
  }
  log({ event: next ? "engine-out" : "engine-relit-manual", mode: behaviour ? behaviour.state.mode : "", x: +cur.x.toFixed(2), y: +cur.y.toFixed(2) });
}

// Tray "Sound effects": synthesized WebAudio rotor/engine sounds, default off.
function onSound(next) {
  soundOn = !!next;
  const ok = sfx ? sfx.setEnabled(soundOn) : false;
  log({ event: "sound", on: soundOn, available: !!sfx, ok });
}

function onKeyDown(e) {
  if (!pilot.on) return;
  if (e.code === "Escape") {
    e.preventDefault();
    requestExitPilot("escape");
    return;
  }
  const k = PILOT_KEYS[e.code];
  if (!k) return;
  e.preventDefault();
  if (e.repeat) return;
  pilot[k] = true;
  log({ event: "pilot-key", key: k, down: true, code: e.code, at: Math.round(performance.now()) });
}

function onKeyUp(e) {
  if (!pilot.on) return;
  const k = PILOT_KEYS[e.code];
  if (!k) return;
  e.preventDefault();
  if (!pilot[k]) return;
  pilot[k] = false;
  log({ event: "pilot-key", key: k, down: false, code: e.code, at: Math.round(performance.now()) });
}

function pilotInput() {
  return {
    tilt: (pilot.right ? 1 : 0) - (pilot.left ? 1 : 0),
    climb: (pilot.up ? 1 : 0) - (pilot.down ? 1 : 0),
  };
}

// ------------------------------------------------------------- visual effects

// Skid suspension: a damped spring in sprite pixels. On the ground the static
// sag scales with how much of the weight the skids carry (thrust below
// weight); a touchdown adds a velocity kick proportional to the sink speed,
// so the body dips and settles visibly.
function stepGear(dt, grounded, thrust) {
  const load = grounded ? clamp(1 - thrust / (CFG.MASS * CFG.GRAVITY), 0, 1) : 0;
  const eq = FX.skidSag * load;
  gear.vel += (-FX.skidK * (gear.comp - eq) - FX.skidC * gear.vel) * dt;
  gear.comp += gear.vel * dt;
  if (gear.comp < 0) {
    gear.comp = 0;
    if (gear.vel < 0) gear.vel = 0;
  }
  if (gear.comp > FX.skidMax) {
    gear.comp = FX.skidMax;
    if (gear.vel > 0) gear.vel = 0;
  }
}

// Rotor-wash strength at the ground: how low the craft is times how much air
// the rotor is moving.
function washAt(y, omega) {
  const alt = y - CFG.SKID_DROP;
  return clamp(1 - alt / FX.dustAlt, 0, 1) * clamp((omega - FX.dustOmega) / 16, 0, 1);
}

// Start (or restart) the ground dust ring: a quick, strong burst on touchdown,
// or a slower loop while the rotor wash reaches the ground.
function startDust(touch, sink, wash = 0) {
  if (!view.dust) return;
  dust.playing = true;
  dust.t = 0;
  if (touch) {
    dust.dur = FX.dustTouchTime;
    dust.strength = clamp(0.6 + sink * 0.5, 0.6, 1);
  } else {
    dust.dur = FX.dustRingTime;
    dust.strength = 0.4 + 0.6 * clamp((wash - FX.dustWash) / 0.45, 0, 1);
  }
}

function spawnSmoke(ix, iy, itheta, iomega) {
  if (smoke.parts.length >= FX.smokeMax) return;
  const E = FX.exhaust, m = CFG.M_PER_SPRITE_PX;
  const c = Math.cos(itheta), s = Math.sin(itheta);
  // Exhaust port: sprite offset mirrored by heading, then rotated with tilt.
  const lx = heading * E.x * m, ly = -E.y * m;
  const ox = lx * c - ly * s, oy = lx * s + ly * c;
  // Jet leaves along the tail (-x in the body frame), mirrored and tilted.
  const jet = FX.smokeVx * (0.65 + 0.5 * clamp(iomega / CFG.OMEGA_HOVER, 0, 1.2));
  const bx = -heading * c, by = -heading * s;
  const rnd = () => Math.random() * 2 - 1;
  smoke.parts.push({
    x: ix + ox + rnd() * 0.03,
    y: iy + oy + rnd() * 0.02,
    vx: bx * jet + rnd() * FX.smokeSpread,
    vy: by * jet + FX.smokeVy + rnd() * FX.smokeSpread * 0.6,
    age: 0,
    life: FX.smokeLife * (0.75 + Math.random() * 0.5),
  });
}

function stepSmoke(dt) {
  const drag = Math.exp(-FX.smokeDrag * dt);
  const parts = smoke.parts;
  let n = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    p.age += dt;
    if (p.age >= p.life) continue;
    p.vx *= drag;
    // drift toward the warm-smoke terminal rise speed
    p.vy = p.vy * drag + FX.smokeBuoyancy * (1 - drag);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    parts[n++] = p;
  }
  parts.length = n;
}

// Advance the visual effects one rendered frame (dt is wall-clock seconds).
function updateFx(ix, iy, itheta, iomega, dt) {
  // Dust ring: touchdown burst, then a loop whenever wash reaches the ground.
  const wash = washAt(iy, iomega);
  if (dust.playing) {
    dust.t += dt;
    if (dust.t >= dust.dur) {
      if (wash >= FX.dustWash) startDust(false, 0, wash);
      else {
        dust.playing = false;
        dust.t = 0;
      }
    }
  } else if (wash >= FX.dustWash) {
    startDust(false, 0, wash);
  }

  // Exhaust smoke: emission scales with rotor speed (power) and collective.
  if (!grab.held && iomega > FX.smokeOmega) {
    const power = clamp((iomega - FX.smokeOmega) / (CFG.OMEGA_HOVER - FX.smokeOmega), 0, 1.15);
    const pitch = 0.55 + 0.45 * clamp(sim.state.u / 1.1, 0, 1);
    smoke.emitAcc += FX.smokeRate * power * pitch * dt;
    let guard = 0;
    while (smoke.emitAcc >= 1 && guard++ < 4) {
      smoke.emitAcc -= 1;
      if (smoke.parts.length >= FX.smokeMax) {
        smoke.emitAcc = 0;
        break;
      }
      spawnSmoke(ix, iy, itheta, iomega);
    }
    if (smoke.emitAcc > 2) smoke.emitAcc = 2;
  } else if (smoke.emitAcc > 0) {
    smoke.emitAcc = Math.max(0, smoke.emitAcc - dt * 2);
  }
  stepSmoke(dt);
}

// ---------------------------------------------------------------- frame loop

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  if (!paused) {
    acc += dt;
    let steps = 0;
    while (acc >= CFG.DT && steps < 24) {
      prev = { ...cur };
      if (grab.held) {
        stepGrab(CFG.DT);
        wasGrounded = false;
        airVy = 0;
        stepGear(CFG.DT, false, 0);
      } else {
        if (pilot.on) {
          const inp = pilotInput();
          sim.pilot(inp.tilt, inp.climb);
        } else {
          behaviour.update(CFG.DT);
        }
        sim.step(CFG.DT);
        const s = sim.state;
        cur.x = s.x;
        cur.y = s.y;
        cur.theta = s.theta;
        cur.omega = s.omega;

        // Touchdown: kick the skid gear and burst the dust ring (not at boot,
        // when the parked craft first touches the skid line with the rotor off).
        if (s.grounded && !wasGrounded) {
          const sink = Math.max(0, -airVy);
          gear.vel += sink * FX.skidKick;
          if (sfx) sfx.touchdown(sink);
          if (s.omega > FX.dustOmega) startDust(true, sink);
        } else if (!s.grounded) {
          airVy = s.vy;
        }
        wasGrounded = s.grounded;
        stepGear(CFG.DT, s.grounded, s.thrust);
      }
      acc -= CFG.DT;
      steps++;
    }
    if (steps === 24) acc = 0;

    // The behaviour relights the engine after an autorotation landing; clear
    // the tray checkbox when the sim state flips back on its own.
    if (sim.state.engineOut !== engineFlag) {
      engineFlag = sim.state.engineOut;
      if (!engineFlag) {
        if (api && api.engineRelit) api.engineRelit();
        if (sfx) sfx.relight();
        log({ event: "engine-relit", mode: behaviour.state.mode });
      }
    }

    if (!grab.held) {
      if (sim.state.vx > HEADING_VX) heading = 1;
      else if (sim.state.vx < -HEADING_VX) heading = -1;
    }

    const alpha = acc / CFG.DT;
    const ix = prev.x + (cur.x - prev.x) * alpha;
    const iy = prev.y + (cur.y - prev.y) * alpha;
    const itheta = prev.theta + (cur.theta - prev.theta) * alpha;
    const iomega = prev.omega + (cur.omega - prev.omega) * alpha;

    // Visual rotor phase integrates rotor speed (two-blade disc repeats every
    // pi, so slow frames are picked from |cos(phase)|).
    rotorPhase = (rotorPhase + iomega * dt) % (Math.PI * 2);
    tailPhase = (tailPhase + iomega * TAIL_RATIO * dt) % (Math.PI * 2);

    updateFx(ix, iy, itheta, iomega, dt);
    if (sfx) sfx.update({ omega: iomega, vx: sim.state.vx, vy: sim.state.vy, grounded: sim.state.grounded, engineOut: sim.state.engineOut, paused: false, dt });
    draw(ix, iy, itheta, iomega);

    // If the helicopter moves out from under a stationary hover cursor, drop
    // interactivity again so clicks pass through.
    if (!grab.held && hovered && pointer.inside) {
      if (!hitTest(pointer.clientX, pointer.clientY)) setHover(false);
    }
  } else {
    acc = 0;
    if (sfx) sfx.update({ omega: cur.omega, vx: 0, vy: 0, grounded: false, engineOut: sim ? sim.state.engineOut : false, paused: true, dt });
    draw(cur.x, cur.y, cur.theta, cur.omega);
  }

  if (now - telemetryAt > 1000) {
    telemetryAt = now;
    const s = sim.state;
    const bs = behaviour.state;
    log({
      t: +s.t.toFixed(1),
      mode: pilot.on ? "pilot" : grab.held ? "grab" : bs.mode,
      paused,
      pilot: pilot.on ? pilotInput() : undefined,
      x: +cur.x.toFixed(2),
      y: +cur.y.toFixed(2),
      vx: +(grab.held ? grab.vel.x : s.vx).toFixed(2),
      vy: +(grab.held ? grab.vel.y : s.vy).toFixed(2),
      tiltDeg: +((cur.theta * 180) / Math.PI).toFixed(1),
      omega: +cur.omega.toFixed(1),
      u: +s.u.toFixed(2),
      grounded: grab.held ? false : s.grounded,
      engineOut: s.engineOut || undefined,
      sound: soundOn || undefined,
      heading,
      leg: bs.leg,
      land: bs.mode === "landing" ? bs.landPhase : undefined,
      autorot: bs.mode === "autorot" ? bs.autorotPhase : undefined,
      target: [+bs.targetX.toFixed(2), +bs.targetY.toFixed(2)],
      fx: {
        comp: +gear.comp.toFixed(2),
        dust: dust.playing ? +(dust.t / dust.dur).toFixed(2) : -1,
        smoke: smoke.parts.length,
      },
    });
  }
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- rendering

function tiltFrameDeg(thetaRad) {
  const max = view.tilt.max;
  const step = view.tilt.step;
  // Flipped flight uses the mirrored tilt: nose-down left = negative mirrored deg.
  const deg = (thetaRad * heading * 180) / Math.PI;
  return clamp(Math.round(deg / step) * step, -max, max);
}

function rotorSlowIndex() {
  // |cos| of the blade azimuth picks the foreshortened frames 1, .87, .5, 0.
  const c = Math.abs(Math.cos(rotorPhase));
  if (c > 0.93) return 0;
  if (c > 0.68) return 1;
  if (c > 0.25) return 2;
  return 3;
}

function tailSlowIndex() {
  // Two blades repeat every 180 degrees: four frames per half turn (0/45/90/135).
  return Math.floor(((tailPhase % Math.PI) / Math.PI) * 4) & 3;
}

// Tail-rotor overlay in the anchor frame of the body (scale heading*K, K).
// The hub offset follows the fuselage tilt like the tilt ladder does; the
// spinning disc is round, so only its centre needs to rotate. The top-left is
// snapped to device pixels so the nearest-neighbour blit stays crisp.
function drawTailRotor(deg, iomega, K) {
  const tail = view.tail;
  if (!tail) return;
  const anchor = view.manifest.sprites.heli_body.anchor;
  const hx = tail.hubInBody.x - anchor.x, hy = tail.hubInBody.y - anchor.y;
  const a = (deg * Math.PI) / 180;
  const rx = hx * Math.cos(a) + hy * Math.sin(a);
  const ry = -hx * Math.sin(a) + hy * Math.cos(a);
  const u = Math.round((rx - tail.pivot.x) * K) / K;
  const v = Math.round((ry - tail.pivot.y) * K) / K;
  if (iomega < ROTOR_STOP) {
    ctx.drawImage(tail.rest, u, v, tail.w, tail.h);
    return;
  }
  const blurMix = clamp((iomega - TAIL_BLUR_START) / (TAIL_BLUR_END - TAIL_BLUR_START), 0, 1);
  const slowAlpha = 1 - blurMix;
  if (slowAlpha > 0.01) {
    ctx.save();
    ctx.globalAlpha = slowAlpha;
    ctx.drawImage(tail.slow[tailSlowIndex()], u, v, tail.w, tail.h);
    ctx.restore();
  }
  if (blurMix > 0.01) {
    ctx.save();
    ctx.globalAlpha = blurMix * TAIL_BLUR_ALPHA;
    ctx.drawImage(tail.blur, u, v, tail.w, tail.h);
    ctx.restore();
  }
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

// Rotor-wash dust ring on the ground line, centred under the craft.
function drawDust(x) {
  if (!dust.playing || !view.dust) return;
  const d = view.dust;
  const f = Math.min(d.imgs.length - 1, Math.floor((dust.t / dust.dur) * d.imgs.length));
  ctx.save();
  ctx.globalAlpha = clamp(dust.strength, 0, 1);
  ctx.translate(Math.round(x * view.pxPerM), canvas.height);
  ctx.scale(view.K, view.K);
  ctx.drawImage(d.imgs[f], -d.pivot.x, -d.pivot.y, d.w, d.h);
  ctx.restore();
}

// Exhaust smoke puffs, drawn behind the fuselage so the trail emerges from
// under the cowling and drifts back.
function drawSmoke() {
  const s = view.smoke;
  if (!s || !smoke.parts.length) return;
  const n = s.imgs.length;
  for (const p of smoke.parts) {
    const u = p.age / p.life;
    const f = Math.min(n - 1, Math.floor(u * n));
    // quick fade-in, long fade-out
    const alpha = clamp(Math.min(1, p.age / 0.05) * (1 - Math.pow(u, 2.2)), 0, 1);
    if (alpha <= 0.01) continue;
    const px = Math.round(p.x * view.pxPerM);
    const py = Math.round(canvas.height - p.y * view.pxPerM);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(px, py);
    ctx.scale(view.K, view.K);
    ctx.drawImage(s.imgs[f], -s.w / 2, -s.h / 2, s.w, s.h);
    ctx.restore();
  }
}

function draw(ix, iy, itheta, iomega) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!view.tilt) return;

  const K = view.K;
  const ax = Math.round(ix * view.pxPerM);
  const ayGround = Math.round(canvas.height - iy * view.pxPerM);
  // Skid compression: the body (and rotor on its mast) dips toward the ground.
  const bump = Math.round(gear.comp * K);
  const ay = ayGround + bump;

  drawShadow(ix, iy);
  drawDust(ix);
  drawSmoke();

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

  // Tail rotor on the fin (behind the main rotor in draw order).
  drawTailRotor(deg, iomega, K);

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
      ctx.drawImage(r.slow[rotorSlowIndex()], rdx, rdy, r.w, r.h);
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

  lastDraw = {
    ax,
    ay,
    K,
    heading,
    pivot: t.pivot,
    deg,
    rotating,
    bodyMask: t.masks.get(String(deg)),
    blurMask: view.blurTilt.masks.get(String(deg)),
  };
}

window.addEventListener("resize", layout);
window.addEventListener("mousemove", onMouseMove);
window.addEventListener("mousedown", onMouseDown);
window.addEventListener("mouseup", onMouseUp);
window.addEventListener("keydown", onKeyDown);
window.addEventListener("keyup", onKeyUp);
window.addEventListener("contextmenu", (e) => e.preventDefault());
window.addEventListener("blur", () => {
  if (grab.held) endGrab();
  // Clicking another window (or anything that steals focus) hands the
  // helicopter back to the autopilot, once the tray menu has finished closing.
  if (pilot.on && performance.now() >= pilot.armAt) requestExitPilot("blur");
});
document.addEventListener("mouseleave", onMouseLeave);
document.documentElement.addEventListener("mouseleave", onMouseLeave);
window.addEventListener("mouseout", (e) => {
  if (!e.relatedTarget) onMouseLeave();
});
if (api) api.onPause(onPause);
if (api && api.onPilot) api.onPilot(onPilot);
if (api && api.onEngineOut) api.onEngineOut(onEngineOut);
if (api && api.onSound) api.onSound(onSound);
init().catch((err) => log("init failed: " + (err && err.message ? err.message : String(err))));
