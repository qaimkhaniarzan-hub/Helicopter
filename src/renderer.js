"use strict";

// Increment 3: draw the generated Codixel helicopter sprite (manifest-driven).
// Static for now: one base sprite anchored near the lower-middle of the work
// area. Physics/animation arrive in later increments.

const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
ctx.imageSmoothingEnabled = false;

const manifestUrl = "../assets/generated/manifest.json";
const state = { manifest: null, image: null, entry: null };

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("failed to load " + src));
    img.src = src;
  });
}

async function init() {
  const manifest = await (await fetch(manifestUrl)).json();
  const entry = manifest.sprites.heli_base;
  state.manifest = manifest;
  state.entry = entry;
  state.image = await loadImage("../assets/generated/" + entry.file);
  resize();
}

function resize() {
  canvas.width = Math.round(window.innerWidth * devicePixelRatio);
  canvas.height = Math.round(window.innerHeight * devicePixelRatio);
  canvas.style.width = window.innerWidth + "px";
  canvas.style.height = window.innerHeight + "px";
  ctx.imageSmoothingEnabled = false;
  draw();
}

function log(...args) {
  console.log("[heli] " + args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const { entry, image, manifest } = state;
  if (!entry || !image) return;
  const K = manifest.scale * devicePixelRatio; // device px per sprite px
  // Rest position: slightly above the taskbar, horizontally centred.
  const worldX = Math.round(canvas.width * 0.5);
  const worldY = Math.round(canvas.height - 150 * devicePixelRatio);
  log("draw", { cw: canvas.width, ch: canvas.height, innerW: window.innerWidth, innerH: window.innerHeight, dpr: devicePixelRatio, K, worldX, worldY });
  const dx = Math.round(worldX - entry.anchor.x * K);
  const dy = Math.round(worldY - entry.anchor.y * K);
  ctx.drawImage(image, 0, 0, entry.w, entry.h, dx, dy, entry.w * K, entry.h * K);
}

window.addEventListener("resize", resize);
init().catch((err) => console.error("[heli] init failed:", err));
