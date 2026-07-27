const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('myboy', {
  // ── Navigation ──
  navigateBack:    () => ipcRenderer.send('navigate-back'),
  navigateForward: () => ipcRenderer.send('navigate-forward'),
  navigateRefresh: () => ipcRenderer.send('navigate-refresh'),
  navigateTo:      (url) => ipcRenderer.send('navigate-to', url),

  // ── Opacity ──
  setWebOpacity: (val) => ipcRenderer.send('set-web-opacity', val),
  setBarOpacity: (val) => ipcRenderer.send('set-bar-opacity', val),

  // ── Modes ──
  toggleClickThrough: () => ipcRenderer.send('toggle-click-through'),
  toggleAutoHide:     () => ipcRenderer.send('toggle-auto-hide'),
  getAutoHide:        () => ipcRenderer.sendSync('get-auto-hide'),
  toggleAlwaysOnTop:  () => ipcRenderer.send('toggle-always-on-top'),

  // ── Window drag (native CSS drag handles movement; this only unsnaps first) ──
  windowDragStart: () => ipcRenderer.send('window-drag-start'),

  // ── Window control ──
  hideWindow: () => ipcRenderer.send('hide-window'),
  quitApp:    () => ipcRenderer.send('quit-app'),

  // ── Webview URL sync ──
  webviewUrlChanged: (url) => ipcRenderer.send('webview-url-changed', url),

  // ── Click-through interaction (renderer → main) ──
  setWindowInteractive: (interactive) => ipcRenderer.send('set-window-interactive', interactive),

  // ── Events (main → renderer) ──
  onSettingsLoaded:      (cb) => ipcRenderer.on('settings-loaded',       (_e, d) => cb(d)),
  onNavBack:             (cb) => ipcRenderer.on('nav-back',              () => cb()),
  onNavForward:          (cb) => ipcRenderer.on('nav-forward',           () => cb()),
  onNavRefresh:          (cb) => ipcRenderer.on('nav-refresh',           () => cb()),
  onNavTo:               (cb) => ipcRenderer.on('nav-to',                (_e, u) => cb(u)),
  onWebOpacity:          (cb) => ipcRenderer.on('web-opacity',            (_e, v) => cb(v)),
  onBarOpacity:          (cb) => ipcRenderer.on('bar-opacity',            (_e, v) => cb(v)),
  onClickThroughChanged: (cb) => ipcRenderer.on('click-through-changed',  (_e, v) => cb(v)),
  onAutoHideChanged:     (cb) => ipcRenderer.on('auto-hide-changed',     (_e, v) => cb(v)),
  onAlwaysOnTopChanged:  (cb) => ipcRenderer.on('always-on-top-changed', (_e, v) => cb(v)),
  onMouseProximity:      (cb) => ipcRenderer.on('mouse-proximity',        (_e, v) => cb(v)),
  onNavigateWebview:     (cb) => ipcRenderer.on('navigate-webview',       (_e, u) => cb(u)),
});
