"use strict";

const { contextBridge, ipcRenderer } = require("electron");

// Increment 6 bridge: let the renderer ask for mouse interactivity when the
// cursor is over the helicopter, and receive tray pause/resume commands.
// Increment 8 adds the engine-out demo toggle and the sound-effects toggle.
contextBridge.exposeInMainWorld("heli", {
  version: "0.1.0",
  setInteractive(interactive) {
    ipcRenderer.send("heli:set-interactive", !!interactive);
  },
  rendererReady() {
    ipcRenderer.send("heli:renderer-ready");
  },
  onPause(callback) {
    const listener = (_event, paused) => callback(!!paused);
    ipcRenderer.on("heli:pause", listener);
    return () => ipcRenderer.removeListener("heli:pause", listener);
  },
  onPilot(callback) {
    const listener = (_event, on) => callback(!!on);
    ipcRenderer.on("heli:pilot", listener);
    return () => ipcRenderer.removeListener("heli:pilot", listener);
  },
  exitPilot() {
    ipcRenderer.send("heli:exit-pilot");
  },
  onEngineOut(callback) {
    const listener = (_event, on) => callback(!!on);
    ipcRenderer.on("heli:engine-out", listener);
    return () => ipcRenderer.removeListener("heli:engine-out", listener);
  },
  engineRelit() {
    ipcRenderer.send("heli:engine-relit");
  },
  onSound(callback) {
    const listener = (_event, on) => callback(!!on);
    ipcRenderer.on("heli:sound", listener);
    return () => ipcRenderer.removeListener("heli:sound", listener);
  },
});
