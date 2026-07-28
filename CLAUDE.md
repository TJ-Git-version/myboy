# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm start              # Launch the app in development mode
npm run build:portable # Build Windows portable .exe
npm run build:installer # Build Windows NSIS installer
npm run build:mac      # Cross-compile macOS .tar.gz (from Windows)
```

No test/lint commands exist yet.

## Git Commit Convention

Use [Conventional Commits](https://www.conventionalcommits.org/) with Chinese descriptions:

```
<type>: <subject>

<optional body>
```

### Types

| Type     | Usage                         | Example                                      |
|----------|-------------------------------|----------------------------------------------|
| `feat`   | 新功能                         | `feat: add always-on-top toggle button`      |
| `fix`    | 修复 Bug                      | `fix: prevent external protocol popup dialog`|
| `docs`   | 文档更新                       | `docs: update README for v1.1.0 features`    |
| `perf`   | 性能优化                       | `perf: reduce mouse polling interval to 100ms`|
| `refactor`| 代码重构（不改变功能）          | `refactor: extract auto-hide reveal logic`   |
| `style`  | 代码格式（不影响功能）          | `style: fix indentation in renderer.js`      |
| `chore`  | 构建/配置/工具链               | `chore: update electron-builder config`      |
| `release`| 版本发布                       | `release: v1.1.0`                            |

### Examples

```
feat: add always-on-top toggle button on control bar
fix: intercept bytedance:// protocol popup on Windows
perf: reduce mouse tracking polling to 100ms, optimize IPC
docs: update README with new features and Ctrl+F1 shortcut
release: v1.1.0
```

## GitHub Release

Use `gh` CLI to create releases with artifacts:

```bash
# Create release with portable exe + installer
gh release create v<version> \
  --title "v<version>" \
  --notes "## v<version> 更新内容

- <bullet points>" \
  "release/myboy-<version>-portable.exe" \
  "release/myboy-<version>-setup.exe"

# Update existing release notes
gh release edit v<version> --notes "<markdown>"
```

## Architecture

### Process Model (Electron)

```
main.js (主进程) ──IPC──▶ preload.js (contextBridge) ──▶ renderer/ (渲染进程)
```

**Main process** (`main.js`):
- Owns the `BrowserWindow` (transparent, frameless, always-on-top)
- Creates system `Tray` with context menu
- Registers global shortcut `Ctrl+Shift+M`
- Polls `screen.getCursorScreenPoint()` every 100ms for mouse tracking
- Handles all IPC from renderer via `ipcMain.on()`
- Edge snap logic: `autoHideSnap()` / `unsnapWindow()` / `slideWindow()`

**Preload** (`preload.js`):
- Exposes a `window.myboy` API via `contextBridge.exposeInMainWorld()`
- Maps IPC channels bidirectionally: renderer sends → main receives; main sends → renderer listens
- All channels are plain strings (no channel constants/enums)

**Renderer** (`renderer/renderer.js`):
- ControlBar UI: navigation buttons, URL input, opacity sliders, menu dropdown
- `updateClickThroughBoundary()` — 100ms interval, checks if cursor is over control bar
  vs webview area to toggle `setIgnoreMouseEvents()` for click-through mode
- `updateAutoHideUI()` / `updateClickThroughUI()` — sync button state

### Key IPC Channels

| Direction | Channel | Purpose |
|-----------|---------|---------|
| Renderer→Main | `navigate-*` | Webview navigation (back/forward/refresh/to) |
| Renderer→Main | `set-*-opacity` | Save opacity to settings |
| Renderer→Main | `toggle-click-through` | Toggle mouse passthrough mode |
| Renderer→Main | `toggle-auto-hide` | Toggle auto-hide on mouse leave |
| Renderer→Main | `set-window-interactive` | In click-through mode, make control bar clickable |
| Main→Renderer | `settings-loaded` | Restore persisted state on startup |
| Main→Renderer | `mouse-proximity` | Notify whether cursor is inside window bounds |
| Main→Renderer | `click-through-changed` | Sync toggle state |
| Main→Renderer | `auto-hide-changed` | Sync toggle state |

### State Variables (main.js globals)

- `clickThroughMode` — 🔒/🔓 passthrough state
- `autoHide` — 🕵️ mouse‑leave auto‑snap toggle
- `isSnapped` / `snapEdge` — window partially off‑screen (auto‑hide)
- `autoHideTimer` — 300ms debounce before snapping
- `autoHideBlockTicks` — cooldown counter to prevent flickering

### Persistence (`settings/store.js`)

Simple JSON file at `~/.myboy/settings.json`. No schema validation. Keys:
`windowX`, `windowY`, `windowWidth`, `windowHeight`, `webOpacity`,
`barOpacity`, `clickThrough`, `autoHide`, `lastUrl`.

### Drag & Click‑through

- Window dragging uses CSS `-webkit-app-region: drag` on `#drag-region`
  (native OS handling, no IPC overhead).
- Interactive elements (buttons, inputs) use `-webkit-app-region: no-drag`.
- Click‑through mode uses `mainWindow.setIgnoreMouseEvents(true/false, { forward: true })`.
  The renderer polls cursor position to decide whether control bar should be interactive.

### Edge Cases to Maintain

- `webContents.send()` must be wrapped in `try/catch` or guarded by
  `isDestroyed()` due to race with window close.
- `screen.getCursorScreenPoint()` works even when `setIgnoreMouseEvents(true)`.
- The window `close` event is prevented (hides to tray instead); only
  `app.exit()` fully quits.
- `geomTimer` debounces save-on‑move/resize to 400ms; it skips saving while
  `isSnapped` is true.
