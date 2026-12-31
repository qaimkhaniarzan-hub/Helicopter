"use strict";

// Increment 1: placeholder renderer. Draws one small pixel marker so the
// transparent overlay can be verified; the real Codixel sprite replaces this.
const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");

function resize() {
  canvas.width = window.innerWidth * devicePixelRatio;
  canvas.height = window.innerHeight * devicePixelRatio;
  canvas.style.width = window.innerWidth + "px";
  canvas.style.height = window.innerHeight + "px";
  draw();
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const s = Math.max(1, Math.round(devicePixelRatio));
  const x = Math.round(canvas.width / 2);
  const y = Math.round(canvas.height * 0.6);
  ctx.fillStyle = "#1b1f2a";
  ctx.fillRect(x - 4 * s, y - 2 * s, 9 * s, 5 * s);
  ctx.fillStyle = "#9ad14b";
  ctx.fillRect(x - 3 * s, y - 1 * s, 7 * s, 3 * s);
  ctx.fillStyle = "#1b1f2a";
  ctx.fillRect(x, y - 4 * s, s, 2 * s);
  ctx.fillRect(x - 4 * s, y - 4 * s, 9 * s, s);
}

window.addEventListener("resize", resize);
resize();
