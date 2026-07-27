const {
  app, BrowserWindow, ipcMain, globalShortcut,
  Tray, Menu, nativeImage, screen,
} = require('electron');
const path = require('path');
const settings = require('./settings/store');

// ─── State ──────────────────────────────────────────────────────────────────
let mainWindow = null;
let tray = null;
let isQuitting = false;
let clickThroughMode = false;
let isSnapped = false;
let snapEdge = null;
let mouseCheckTimer = null;
let slideTimer = null;
let autoHide = false;              // 鼠标离开时自动吸附隐藏
let autoHideTimer = null;          // 延迟触发 autoHideSnap
let autoHideBlockTicks = 0;        // 防止来回闪烁的冷却计数
let snapFromAutoHide = false;      // snap 均由 auto-hide 触发（已移除手动拖拽 snap）

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Clamp a number between min and max */
function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

/** Ensure a bounds rect stays fully within the display work-area */
function clampToDisplay(bounds) {
  const display = screen.getDisplayNearestPoint({ x: bounds.x, y: bounds.y });
  const wa = display.workArea;
  return {
    x: clamp(bounds.x, wa.x, wa.x + wa.width - Math.min(bounds.width, wa.width)),
    y: clamp(bounds.y, wa.y, wa.y + wa.height - Math.min(bounds.height, wa.height)),
    width: Math.min(bounds.width, wa.width),
    height: Math.min(bounds.height, wa.height),
  };
}

// ─── Window Creation ────────────────────────────────────────────────────────

function createWindow() {
  const savedW = settings.get('windowWidth', 800);
  const savedH = settings.get('windowHeight', 600);
  const savedX = settings.get('windowX', null);
  const savedY = settings.get('windowY', null);
  const display = screen.getPrimaryDisplay();
  const { width: sw, height: sh } = display.size;

  let x = savedX;
  let y = savedY;
  if (x === null || y === null) {
    x = Math.round((sw - savedW) / 2);
    y = Math.round((sh - savedH) / 2);
  }
  // clamp position so window isn't off-screen on resolution change
  const clamped = clampToDisplay({ x, y, width: savedW, height: savedH });

  mainWindow = new BrowserWindow({
    width: savedW,
    height: savedH,
    x: clamped.x,
    y: clamped.y,
    minWidth: 300,
    minHeight: 200,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  mainWindow.setVisibleOnAllWorkspaces(true);

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // ── restore settings once loaded ──
  mainWindow.webContents.on('did-finish-load', () => {
    clickThroughMode = settings.get('clickThrough', false);
    autoHide = settings.get('autoHide', false);
    mainWindow.webContents.send('settings-loaded', {
      webOpacity:   settings.get('webOpacity', 1),
      barOpacity:   settings.get('barOpacity', 1),
      clickThrough: clickThroughMode,
      autoHide,
      lastUrl:      settings.get('lastUrl', 'https://www.douyin.com'),
    });
    applyClickThrough(clickThroughMode);
    mainWindow.show();
  });

  // ── save window geometry on change ──
  let geomTimer = null;
  const saveGeom = () => {
    if (geomTimer) clearTimeout(geomTimer);
    geomTimer = setTimeout(() => {
      if (mainWindow && !isSnapped) {
        const b = mainWindow.getBounds();
        settings.set('windowWidth',  b.width);
        settings.set('windowHeight', b.height);
        settings.set('windowX', b.x);
        settings.set('windowY', b.y);
      }
    }, 400);
  };
  mainWindow.on('resize', saveGeom);
  mainWindow.on('move', saveGeom);

  // ── hide → tray instead of close ──
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });

  // ── start mouse tracking ──
  startMouseTracking();
}

// ─── Click-through ──────────────────────────────────────────────────────────

function applyClickThrough(enabled) {
  clickThroughMode = enabled;
  if (!mainWindow) return;
  if (enabled) {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    mainWindow.setIgnoreMouseEvents(false);
  }
}

// Called from renderer when it detects the mouse entering / leaving control bar
ipcMain.on('set-window-interactive', (_e, interactive) => {
  if (!mainWindow || !clickThroughMode) return;
  if (interactive) {
    mainWindow.setIgnoreMouseEvents(false);
  } else {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  }
});

// ─── Auto-hide ──────────────────────────────────────────────────────────────

function getCurrentDisplay() {
  if (!mainWindow) return screen.getPrimaryDisplay();
  const b = mainWindow.getBounds();
  return screen.getDisplayNearestPoint({ x: b.x, y: b.y });
}

function unsnapWindow() {
  if (!mainWindow || !isSnapped) return;
  const b = mainWindow.getBounds();
  // 恢复到 auto-hide 前保存的原始位置
  const target = {
    x: settings.get('windowX', b.x),
    y: settings.get('windowY', b.y),
    width: b.width,
    height: b.height,
  };
  isSnapped = false;
  snapEdge = null;
  snapFromAutoHide = false;
  slideWindow(target);
}

function slideWindow(target, _duration = 0) {
  // 不用逐帧动画，直接瞬移 — 消除 setInterval + setBounds 卡顿
  if (!mainWindow) return;
  if (slideTimer) { clearInterval(slideTimer); slideTimer = null; }
  mainWindow.setBounds(target);
}

/**
 * Snap to the nearest screen edge (used by auto-hide).
 * Unlike checkSnap(), this does NOT require the window to already be near the edge.
 */
function autoHideSnap() {
  if (!mainWindow || isSnapped) return;
  const b = mainWindow.getBounds();
  const d = getCurrentDisplay();
  const wa = d.workArea;

  // Save current position so we can restore later
  settings.set('windowX', b.x);
  settings.set('windowY', b.y);

  // Pick nearest edge
  const distL = Math.abs(b.x - wa.x);
  const distR = Math.abs(b.x + b.width - (wa.x + wa.width));
  const distT = Math.abs(b.y - wa.y);

  let edge = 'left';
  let min = distL;
  if (distR < min) { edge = 'right'; min = distR; }
  if (distT < min) { edge = 'top';   min = distT; }

  snapEdge = edge;
  isSnapped = true;
  snapFromAutoHide = true;  // 标记由 auto-hide 触发

  const grip = 6;
  let target = { ...b };
  switch (edge) {
    case 'left':   target.x = wa.x - b.width + grip; break;
    case 'right':  target.x = wa.x + wa.width - grip; break;
    case 'top':    target.y = wa.y - b.height + grip; break;
  }
  slideWindow(target);

  // Block re-trigger for a bit
  autoHideBlockTicks = 30;  // ~3 seconds at 100ms interval
}

// ─── Mouse Tracking (poll cursor for snap-reveal & auto-hide) ─────────────

function startMouseTracking() {
  if (mouseCheckTimer) return;
  mouseCheckTimer = setInterval(() => {
    if (!mainWindow || !mainWindow.isVisible()) return;

    const cursor = screen.getCursorScreenPoint();
    const b = mainWindow.getBounds();
    const d = getCurrentDisplay();
    const wa = d.workArea;
    const revealMargin = 40;

    // Cooldown for auto-hide re-trigger
    if (autoHideBlockTicks > 0) autoHideBlockTicks--;

    // ── If snapped: check if mouse is near the snap edge → reveal ──
    if (isSnapped) {
      let near = false;
      switch (snapEdge) {
        case 'left':
          near = cursor.x >= wa.x && cursor.x <= wa.x + revealMargin
              && cursor.y >= b.y && cursor.y <= b.y + b.height;
          break;
        case 'right':
          near = cursor.x >= wa.x + wa.width - revealMargin && cursor.x <= wa.x + wa.width
              && cursor.y >= b.y && cursor.y <= b.y + b.height;
          break;
        case 'top':
          near = cursor.y >= wa.y && cursor.y <= wa.y + revealMargin
              && cursor.x >= b.x && cursor.x <= b.x + b.width;
          break;
      }
      if (near) {
        // Restore to saved position (auto-hide 前保存的原始位置)
        const fullBounds = {
          x: settings.get('windowX', b.x), y: settings.get('windowY', b.y),
          width: b.width, height: b.height,
        };
        isSnapped = false;
        snapEdge = null;
        snapFromAutoHide = false;
        slideWindow(fullBounds);

        // Block auto-hide briefly so the user can interact
        autoHideBlockTicks = 20; // ~2 seconds
      }
      return;
    }

    // ── Not snapped ──

    // Check if cursor is inside the window bounds
    const inside =
      cursor.x >= b.x && cursor.x <= b.x + b.width &&
      cursor.y >= b.y && cursor.y <= b.y + b.height;

    // Auto-hide: mouse left → start timer → snap to edge after delay
    if (autoHide && !isSnapped && !inside && autoHideBlockTicks === 0) {
      if (!autoHideTimer) {
        autoHideTimer = setTimeout(() => {
          autoHideTimer = null;
          if (!mainWindow || !mainWindow.isVisible() || isSnapped) return;
          // Double-check mouse is still outside
          const c2 = screen.getCursorScreenPoint();
          const b2 = mainWindow.getBounds();
          const stillOut = !(
            c2.x >= b2.x && c2.x <= b2.x + b2.width &&
            c2.y >= b2.y && c2.y <= b2.y + b2.height
          );
          if (stillOut) autoHideSnap();
        }, 300);  // 延迟从 600→300ms，响应更快
      }
    } else {
      if (autoHideTimer) { clearTimeout(autoHideTimer); autoHideTimer = null; }
    }

    // Notify renderer of mouse proximity (show/hide control bar)
    try {
      if (!mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('mouse-proximity', inside);
      }
    } catch (_) { /* window may be closing during timeout kill */ }
  }, 100);  // 从 200ms→100ms，鼠标靠近响应更快
}

// ─── Tray ───────────────────────────────────────────────────────────────────

function createTrayIcon() {
  // Embedded 16×16 PNG (blue circle)
  return nativeImage.createFromDataURL(
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAW0lEQVQ4y2N4//49AwMDIwMDAwMDAwMDw7+//xgYGBgY/v37x8DAwMDAwMDA8O/fPwYGAYb/f/8zMDIyYmgmZgAjAwMDw9+/fxkY/v9nYGBgYHj//j3Djx8/UJxFNgAAykwPCaZ4gPoAAAAASUVORK5CYII='
  );
}

function createTray() {
  try {
    const icon = createTrayIcon();
    tray = new Tray(icon);
  } catch (e) {
    console.error('[myboy] Tray icon failed, skipping tray:', e.message);
    return;
  }

  tray.setToolTip('myboy · 摸鱼软件');

  const ctxMenu = Menu.buildFromTemplate([
    {
      label: '显示 / 隐藏',
      click: () => toggleWindow(),
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => { isQuitting = true; app.exit(); },
    },
  ]);

  tray.setContextMenu(ctxMenu);
  tray.on('double-click', () => toggleWindow());
}

function toggleWindow() {
  if (!mainWindow) return;
  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    mainWindow.focus();
    // if was snapped, unsnap
    if (isSnapped) unsnapWindow();
  }
}

// ─── IPC Handlers ───────────────────────────────────────────────────────────

function setupIPC() {
  // Navigate (relayed to webview in renderer)
  ipcMain.on('navigate-back',    () => mainWindow?.webContents.send('nav-back'));
  ipcMain.on('navigate-forward', () => mainWindow?.webContents.send('nav-forward'));
  ipcMain.on('navigate-refresh', () => mainWindow?.webContents.send('nav-refresh'));
  ipcMain.on('navigate-to',      (_e, url) => {
    settings.set('lastUrl', url);
    mainWindow?.webContents.send('nav-to', url);
  });

  // Opacity
  ipcMain.on('set-web-opacity', (_e, val) => {
    settings.set('webOpacity', val);
    mainWindow?.webContents.send('web-opacity', val);
  });
  ipcMain.on('set-bar-opacity', (_e, val) => {
    settings.set('barOpacity', val);
    mainWindow?.webContents.send('bar-opacity', val);
  });

  // Click-through toggle
  ipcMain.on('toggle-click-through', () => {
    applyClickThrough(!clickThroughMode);
    settings.set('clickThrough', clickThroughMode);
    mainWindow?.webContents.send('click-through-changed', clickThroughMode);
  });

  // Window drag (handled natively by CSS `-webkit-app-region: drag`)
  // Only used to unsnap before native drag starts
  ipcMain.on('window-drag-start', () => {
    if (isSnapped) unsnapWindow();
  });

  // Show / hide
  ipcMain.on('hide-window', () => mainWindow?.hide());
  ipcMain.on('quit-app', () => { isQuitting = true; app.exit(); });

  // Webview lifecycle (let main process know about URL changes)
  ipcMain.on('webview-url-changed', (_e, url) => {
    settings.set('lastUrl', url);
  });

  // Auto-hide toggle
  ipcMain.on('toggle-auto-hide', () => {
    autoHide = !autoHide;
    settings.set('autoHide', autoHide);
    if (autoHideTimer) { clearTimeout(autoHideTimer); autoHideTimer = null; }
    if (!autoHide && isSnapped) {
      // Restore window if it was auto-hidden
      unsnapWindow();
    }
    mainWindow?.webContents.send('auto-hide-changed', autoHide);
  });

  // Query current auto-hide state
  ipcMain.on('get-auto-hide', (e) => {
    e.returnValue = autoHide;
  });
}

// ─── App Lifecycle ──────────────────────────────────────────────────────────

app.whenReady().then(() => {
  // Win32: prevent showing in taskbar
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.myboy.app');
  }

  createWindow();
  createTray();
  setupIPC();

  // Ctrl+Shift+M 全局显隐
  globalShortcut.register('CommandOrControl+Shift+M', toggleWindow);
});

app.on('window-all-closed', () => { /* tray keeps app alive */ });
app.on('before-quit', () => {
  isQuitting = true;
  if (mouseCheckTimer) { clearInterval(mouseCheckTimer); mouseCheckTimer = null; }
  if (slideTimer) { clearInterval(slideTimer); slideTimer = null; }
  if (autoHideTimer) { clearTimeout(autoHideTimer); autoHideTimer = null; }
  globalShortcut.unregisterAll();
});
app.on('activate', () => {
  if (!mainWindow) createWindow();
  else mainWindow.show();
});
