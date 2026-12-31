"use strict";

const { app, BrowserWindow, Menu, Tray, globalShortcut, ipcMain, nativeImage, screen } = require("electron");
const path = require("node:path");

// Transparent, frameless, always-on-top overlay window (Increment 6 adds
// click-through hit-testing, drag interaction, a tray menu, and arrow-key
// pilot mode toggled from the tray or with Ctrl+Alt+P; Increment 8 adds the
// engine-out autorotation demo on Ctrl+Alt+E and a synthesized sound toggle).
const PILOT_HOTKEY = "CommandOrControl+Alt+P";
const ENGINE_HOTKEY = "CommandOrControl+Alt+E";
let win = null;
let tray = null;
let trayMenu = null;
let paused = false;
let interactive = false;
let pilot = false;
let engineOut = false;
let sound = false;

const ASSETS = path.join(__dirname, "..", "assets", "generated");

// Synthesized rotor/engine sounds (toggled from the tray) must be allowed to
// start without a click on the transparent overlay.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

// Click-through by default. Electron forwards mousemove while ignoring mouse
// events, so the renderer can ask to become interactive when the cursor is
// over the helicopter sprite and release it again when it leaves.
function setInteractive(next) {
  next = !!next;
  if (!win || win.isDestroyed() || next === interactive) return;
  interactive = next;
  if (interactive) win.setIgnoreMouseEvents(false);
  else win.setIgnoreMouseEvents(true, { forward: true });
  console.log("[main] interactive " + interactive);
}

function buildTrayMenu() {
  trayMenu = Menu.buildFromTemplate([
    { label: paused ? "Resume flight" : "Pause flight", click: () => setPaused(!paused) },
    { type: "separator" },
    { label: "Pilot with arrow keys (Ctrl+Alt+P)", type: "checkbox", checked: pilot, click: () => setPilot(!pilot) },
    { label: "Cut engine — autorotation demo (Ctrl+Alt+E)", type: "checkbox", checked: engineOut, click: () => setEngineOut(!engineOut) },
    { label: "Sound effects", type: "checkbox", checked: sound, click: () => setSound(!sound) },
    { type: "separator" },
    { label: "Quit HeliDesk", click: () => app.quit() },
  ]);
  if (tray) {
    tray.setContextMenu(trayMenu);
    tray.setToolTip(
      paused
        ? "HeliDesk — paused"
        : pilot
          ? "HeliDesk — you have the controls (Esc or click away to hand back)"
          : engineOut
            ? "HeliDesk — engine out: autorotation"
            : "HeliDesk — flying (Ctrl+Alt+P to pilot)"
    );
  }
}

// Engine failure demo: the renderer puts the sim into autorotation and, after
// the emergency landing, relights the engine itself and reports back through
// heli:engine-relit so the tray checkbox clears.
function setEngineOut(next) {
  next = !!next;
  if (next === engineOut) return;
  engineOut = next;
  buildTrayMenu();
  if (win && !win.isDestroyed()) win.webContents.send("heli:engine-out", engineOut);
  console.log("[main] engine out " + engineOut);
}

function setSound(next) {
  next = !!next;
  if (next === sound) return;
  sound = next;
  buildTrayMenu();
  if (win && !win.isDestroyed()) win.webContents.send("heli:sound", sound);
  console.log("[main] sound " + sound);
}

function setPaused(next) {
  paused = !!next;
  // Pausing hands the controls back to the autopilot before the sim freezes.
  if (paused && pilot) setPilot(false);
  buildTrayMenu();
  if (win && !win.isDestroyed()) win.webContents.send("heli:pause", paused);
  console.log("[main] paused " + paused);
}

// Pilot mode makes the overlay focusable so arrow keys reach the renderer.
// The window reclaims focus a few times while the tray menu closes; the
// renderer only auto-exits on blur once that arming delay has passed.
function setPilot(next) {
  next = !!next;
  if (next === pilot) return;
  pilot = next;
  if (pilot) {
    if (paused) setPaused(false);
    if (win && !win.isDestroyed()) {
      win.setFocusable(true);
      win.webContents.send("heli:pilot", true);
      win.focus();
      const refocus = () => {
        if (pilot && win && !win.isDestroyed()) win.focus();
      };
      setTimeout(refocus, 80);
      setTimeout(refocus, 240);
    }
  } else if (win && !win.isDestroyed()) {
    win.webContents.send("heli:pilot", false);
    win.setFocusable(false);
    win.blur();
  }
  buildTrayMenu();
  console.log("[main] pilot " + pilot);
}

function createTray() {
  const iconPath = path.join(ASSETS, "tray-icon.png");
  const icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) console.warn("[main] tray icon missing or empty: " + iconPath);
  tray = new Tray(icon);
  buildTrayMenu();
  tray.on("click", () => tray.popUpContextMenu());
  console.log("[main] tray ready bounds " + JSON.stringify(tray.getBounds()) + " size " + JSON.stringify(icon.getSize()));
}

function createWindow() {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;

  win = new BrowserWindow({
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    focusable: false,
    show: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  interactive = false;
  win.setIgnoreMouseEvents(true, { forward: true });

  win.webContents.on("console-message", (_e, _level, message) => {
    console.log(message);
  });

  win.on("closed", () => {
    win = null;
  });

  win.loadFile(path.join(__dirname, "..", "src", "index.html"));
  win.once("ready-to-show", () => {
    interactive = false;
    win.setIgnoreMouseEvents(true, { forward: true });
    win.show();
  });
}

ipcMain.on("heli:set-interactive", (event, next) => {
  if (!win || event.sender !== win.webContents) return;
  setInteractive(next);
});

ipcMain.on("heli:renderer-ready", (event) => {
  if (!win || event.sender !== win.webContents) return;
  win.webContents.send("heli:pause", paused);
  win.webContents.send("heli:pilot", pilot);
  win.webContents.send("heli:engine-out", engineOut);
  win.webContents.send("heli:sound", sound);
});

ipcMain.on("heli:exit-pilot", (event) => {
  if (!win || event.sender !== win.webContents) return;
  setPilot(false);
});

// The renderer relights the engine after an autorotation landing; just clear
// the tray checkbox (the sim state is already updated in the renderer).
ipcMain.on("heli:engine-relit", (event) => {
  if (!win || event.sender !== win.webContents) return;
  setEngineOut(false);
});

app.whenReady().then(() => {
  createWindow();
  createTray();
  const hotkeyOk = globalShortcut.register(PILOT_HOTKEY, () => setPilot(!pilot));
  console.log("[main] pilot hotkey Ctrl+Alt+P " + (hotkeyOk ? "registered" : "FAILED"));
  const engineOk = globalShortcut.register(ENGINE_HOTKEY, () => setEngineOut(!engineOut));
  console.log("[main] engine hotkey Ctrl+Alt+E " + (engineOk ? "registered" : "FAILED"));

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});

app.on("before-quit", () => {
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
