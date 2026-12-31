"use strict";

const { contextBridge } = require("electron");

// Increment 1: minimal bridge. Main-process APIs get added as features need them.
contextBridge.exposeInMainWorld("heli", {
  version: "0.1.0",
});
