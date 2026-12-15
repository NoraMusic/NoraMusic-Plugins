# NoraMusic-Plugins 仓库规则

本文件适用于 `NoraMusic-Plugins` 中曲库插件、音源插件、SDK、打包工具及商店索引的开发与维护。

## 1. 插件主页单一 UI 标准（强制）

- **唯一标准**：所有带主页的曲库插件**必须使用自定义 UI 模式**，在 `manifest.json` 中声明 `"ui": { "home": "ui/index.html" }`，并在插件目录内提供独立的 `ui/index.html`（完整自主控制 HTML / CSS / JS、布局与动效）。
- **禁止第二套标准**：
  - 严禁依赖桌面端声明式 `HomeContent` 渲染主页；桌面端仅保留自定义 UI 渲染模式。
  - 严禁要求桌面端为插件主页定制样式或动效；任何主页视觉、排版、筛选栏、悬停动效的改动都应在对应插件的 `ui/index.html` 中完成。
- **独立演进原则**：
  - 6 个曲库插件（`kg`、`kw`、`mg`、`qs`、`tx`、`wy`）各自维护独立的 `ui/index.html`，后续可以按需各自演进成完全不同的页面风格与交互，互不耦合。
- **数据与安全边界**：
  - `index.js` 负责上游接口请求（`net.request`）、授权封面地址、KV 缓存与数据结构返回（`home`、`search`、`getPlaylist`、`getLyrics`、`resolvePlaylistRef`）。
  - `ui/index.html` 运行在桌面端沙箱 iframe 中，通过 `window.nora` 桥接调用自身插件的 `catalog.getHome` / `catalog.getPlaylist` / `catalog.search` 与宿主播放/收藏/歌单/主题能力。

## 2. 打包与验证

- 任何插件源码或 `ui/index.html` 修改后，必须运行 `node --test` 验证所有测试通过。
- 更新 `packages/` 中的 `.nmp` 包时，同步更新 `registry.json`（`version`、`url`、`sha256`、`sizeBytes`）并运行 `node tools/export-shiphub.mjs`。
