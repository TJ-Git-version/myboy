/* ═══════════════════════════════════════════════════════════════════════════
   myboy – Renderer Process
   ═══════════════════════════════════════════════════════════════════════════ */

// ─── DOM refs ───────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);

const controlBar   = $('control-bar');
const webview      = $('webview');
const urlInput     = $('url-input');
const btnBack      = $('btn-back');
const btnForward   = $('btn-forward');
const btnRefresh   = $('btn-refresh');
const btnClickThru = $('btn-click-through');
const btnAlwaysOnTop = $('btn-always-on-top');
const btnOpacity   = $('btn-opacity');
const opacityPanel = $('opacity-panel');
const webOpacity   = $('web-opacity');
const barOpacity   = $('bar-opacity');
const btnMenu      = $('btn-menu');
const menuDropdown = $('menu-dropdown');
const menuHide     = $('menu-hide');
const menuQuit     = $('menu-quit');
const menuAutoHide = $('menu-auto-hide');
const dragRegion   = $('drag-region');

// ─── State ──────────────────────────────────────────────────────────────────
let clickThroughActive = false;
let autoHideActive = false;
let alwaysOnTopActive = true;

// ═══════════════════════════════════════════════════════════════════════════
//  Init
// ═══════════════════════════════════════════════════════════════════════════

document.addEventListener('DOMContentLoaded', () => {
  // ── Settings from main ──
  window.myboy.onSettingsLoaded((s) => {
    if (s.lastUrl) {
      urlInput.value = s.lastUrl;
      // 延迟加载网页，避免开机时抢占 CPU
      setTimeout(() => { webview.src = s.lastUrl; }, 3000);
    }

    // Opacity
    webview.style.opacity = s.webOpacity ?? 1;
    webOpacity.value = (s.webOpacity ?? 1) * 100;
    controlBar.style.opacity = s.barOpacity ?? 1;
    barOpacity.value = (s.barOpacity ?? 1) * 100;

    // Click-through
    clickThroughActive = s.clickThrough ?? false;
    updateClickThroughUI();

    // Auto-hide
    if (s.autoHide !== undefined) {
      autoHideActive = s.autoHide;
      updateAutoHideUI();
    }

    // Always-on-top
    if (s.alwaysOnTop !== undefined) {
      alwaysOnTopActive = s.alwaysOnTop;
      updateAlwaysOnTopUI();
    }
  });

  // ── Navigation ──
  btnBack.addEventListener('click',    () => window.myboy.navigateBack());
  btnForward.addEventListener('click', () => window.myboy.navigateForward());
  btnRefresh.addEventListener('click', () => window.myboy.navigateRefresh());

  urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') navigateToURL();
  });

  // ── Click-through toggle ──
  btnClickThru.addEventListener('click', () => window.myboy.toggleClickThrough());

  // ── Always-on-top toggle ──
  btnAlwaysOnTop.addEventListener('click', () => window.myboy.toggleAlwaysOnTop());

  // ── Opacity panel ──
  btnOpacity.addEventListener('click', (e) => {
    e.stopPropagation();
    opacityPanel.classList.toggle('hidden');
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('.opacity-group')) return;
    opacityPanel.classList.add('hidden');
  });

  webOpacity.addEventListener('input', (e) => {
    const val = +e.target.value / 100;
    webview.style.opacity = val;
    window.myboy.setWebOpacity(val);
  });

  barOpacity.addEventListener('input', (e) => {
    const val = +e.target.value / 100;
    controlBar.style.opacity = val;
    window.myboy.setBarOpacity(val);
  });

  // ── Menu ──
  btnMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    menuDropdown.classList.toggle('hidden');
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('.menu-wrap')) return;
    menuDropdown.classList.add('hidden');
  });
  menuHide.addEventListener('click', () => {
    window.myboy.hideWindow();
    menuDropdown.classList.add('hidden');
  });
  menuQuit.addEventListener('click', () => {
    window.myboy.quitApp();
    menuDropdown.classList.add('hidden');
  });

  menuAutoHide.addEventListener('click', () => {
    window.myboy.toggleAutoHide();
    menuDropdown.classList.add('hidden');
  });

  // ── Window drag (CSS `-webkit-app-region: drag` does the heavy lifting) ──
  // CSS drag is handled natively by the OS, much smoother than IPC-per-mousemove.
  // The mousedown handler below only handles unsnap before dragging starts.
  dragRegion.addEventListener('mousedown', (e) => {
    // Skip interactive elements (they have -webkit-app-region: no-drag)
    if (e.target.closest('button, input, .opacity-panel, .dropdown, .menu-wrap')) return;
    // Notify main to unsnap before native drag kicks in
    window.myboy.windowDragStart();
  });

  document.addEventListener('mousemove', (e) => {
    // Track mouse position (used for click‑through boundary detection)
    window._myboy_mouseX = e.clientX;
    window._myboy_mouseY = e.clientY;
  });

  // ── Events from main ──
  window.myboy.onNavBack(()       => webview.canGoBack()    && webview.goBack());
  window.myboy.onNavForward(()    => webview.canGoForward() && webview.goForward());
  window.myboy.onNavRefresh(()    => webview.reload());
  window.myboy.onNavTo((url)      => { webview.src = url; urlInput.value = url; });

  window.myboy.onWebOpacity((v)   => { webview.style.opacity = v; webOpacity.value = v * 100; });
  window.myboy.onBarOpacity((v)   => { controlBar.style.opacity = v; barOpacity.value = v * 100; });

  window.myboy.onClickThroughChanged((enabled) => {
    clickThroughActive = enabled;
    updateClickThroughUI();
    updateClickThroughBoundary();
  });

  // Auto-hide state from main
  window.myboy.onAutoHideChanged((enabled) => {
    autoHideActive = enabled;
    updateAutoHideUI();
  });

  // Always-on-top state from main
  window.myboy.onAlwaysOnTopChanged((enabled) => {
    alwaysOnTopActive = enabled;
    updateAlwaysOnTopUI();
  });

  // Mouse proximity → show / hide control bar
  window.myboy.onMouseProximity((near) => {
    controlBar.classList.toggle('bar-hidden', !near);
  });

  // ── Webview URL sync & protocol guard ──
  webview.addEventListener('will-navigate', (e) => {
    // 阻止非 http/https 协议链接（如 bytedance://）触发系统弹窗
    if (!e.url.startsWith('http://') && !e.url.startsWith('https://')) {
      e.preventDefault();
    }
  });
  // 主进程拦截弹出窗口后通知我们导航
  window.myboy.onNavigateWebview((url) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      webview.src = url;
    }
  });
  webview.addEventListener('did-navigate',         (e) => { urlInput.value = e.url; window.myboy.webviewUrlChanged(e.url); });
  webview.addEventListener('did-navigate-in-page', (e) => { urlInput.value = e.url; });
  webview.addEventListener('page-title-updated',   (e) => e.preventDefault());

  // ── Start periodic click-through boundary check ──
  setInterval(updateClickThroughBoundary, 100);
});

// ═══════════════════════════════════════════════════════════════════════════
//  Helpers
// ═══════════════════════════════════════════════════════════════════════════

function navigateToURL() {
  let raw = urlInput.value.trim();
  if (!raw) return;
  if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
  window.myboy.navigateTo(raw);
  webview.src = raw;
}

function updateClickThroughUI() {
  btnClickThru.textContent = clickThroughActive ? '🔓' : '🔒';
  btnClickThru.title = clickThroughActive
    ? '🔓 点击穿透模式 — 鼠标点击穿透浮窗，直接操作下方窗口'
    : '🔒 可点击模式 — 鼠标点击由浮窗正常接收';
}

function updateAutoHideUI() {
  menuAutoHide.textContent = autoHideActive
    ? '🕵️ 离开自动隐藏: 开 ✓'
    : '🕵️ 离开自动隐藏: 关';
}

function updateAlwaysOnTopUI() {
  btnAlwaysOnTop.textContent = alwaysOnTopActive ? '📌' : '⬇';
  btnAlwaysOnTop.title = alwaysOnTopActive
    ? '📌 窗口置顶 — 浮窗保持在所有窗口前面'
    : '⬇ 取消置顶 — 浮窗可被其他窗口覆盖';
}

/**
 * In click‑through mode, tell the main process whether the cursor is over the
 * control bar (interactive) or the webview area (passthrough).
 * Called on every mousemove and periodically via setInterval.
 */
function updateClickThroughBoundary() {
  if (!clickThroughActive) {
    window.myboy.setWindowInteractive(false);  // main → setIgnoreMouseEvents(false)
    return;
  }

  const mx = window._myboy_mouseX;
  const my = window._myboy_mouseY;
  if (mx == null || my == null) return;  // no mouse event yet

  const rect = controlBar.getBoundingClientRect();
  const overBar = mx >= rect.left && mx <= rect.right
               && my >= rect.top  && my <= rect.bottom;

  // Tell main: true = interactive (cursor on control bar)
  window.myboy.setWindowInteractive(overBar);
}
