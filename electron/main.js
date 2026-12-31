"use strict";

const { app, BrowserWindow, Menu, Tray, globalShortcut, ipcMain, nativeImage, screen } = require("electron");
const path = require("node:path");

// Transparent, frameless, always-on-top overlay window (Increment 6 adds
// click-through hit-testing, drag interaction, a tray menu, and arrow-key
// pilot mode toggled from the tray or with Ctrl+Alt+P).
const PILOT_HOTKEY = "CommandOrControl+Alt+P";
let win = null;
let tray = null;
let trayMenu = null;
let paused = false;
let interactive = false;
let pilot = false;

const ASSETS = path.join(__dirname, "..", "assets", "generated");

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
          : "HeliDesk — flying (Ctrl+Alt+P to pilot)"
    );
  }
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
});

ipcMain.on("heli:exit-pilot", (event) => {
  if (!win || event.sender !== win.webContents) return;
  setPilot(false);
});

app.whenReady().then(() => {
  createWindow();
  createTray();
  const hotkeyOk = globalShortcut.register(PILOT_HOTKEY, () => setPilot(!pilot));
  console.log("[main] pilot hotkey Ctrl+Alt+P " + (hotkeyOk ? "registered" : "FAILED"));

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
