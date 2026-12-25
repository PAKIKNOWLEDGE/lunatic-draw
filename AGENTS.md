# AGENTS.md

给后续维护者（人或 agent）的事实记录。**改代码前先读这一页**，里面每一条都是踩过的坑。

## 1. 项目是什么

把 Excalidraw 的 npm 组件装进 Tauri 2 桌面壳：无限画布、手绘风、截图 `Ctrl+V` 粘贴、`.excalidraw` 文件关联、本地草稿自动保存、中文界面、零遥测。

设计原则：**能少写就少写**。这是一个"假网页应用"，价值在壳（原生窗口、文件、持久化），不在重写画布。

## 2. 技术栈与版本（不要随手升）

| 组件 | 版本 | 说明 |
|---|---|---|
| Tauri | 2.13 | Rust 1.95+，Windows 需 WebView2（Win10/11 自带） |
| Node / pnpm | 24 / 11 | `engines` 已声明 |
| Vite | 8（Rolldown） | 见 §5 的两个坑 |
| React / TS | 19 / 6 | 严格模式，`noUnusedLocals` |
| **@excalidraw/excalidraw** | **`0.18.0-0d9da45`（npm `next`，写死）** | 见 §3 |

依赖安装已走国内源：npm → `registry.npmmirror.com`，cargo → USTC 稀疏索引（`~/.cargo/config.toml`）。

## 3. 为什么钉死在 `next` 而不是 `latest`

`0.18.1`（latest）在暗色模式下用 CSS 反相整个画布：

```css
.excalidraw.theme--dark canvas { filter: invert(93%) hue-rotate(180deg); }
```

后果：**彩色 emoji 被一起反相**（黄色笑脸变深棕）。上游 master 已改为 JS 逐色映射（`applyDarkModeFilter`），`next` 构建里该 CSS 规则已删除。

验证方法（不启动应用）：

```bash
grep -c "theme--dark canvas{filter" node_modules/@excalidraw/excalidraw/dist/prod/index.css   # 必须为 0
grep -rho "applyDarkModeFilter" node_modules/@excalidraw/excalidraw/dist/prod | wc -l         # 必须 > 0
```

`0.18.1` → `next` 的破坏性变更（已迁移，别回退）：

| 旧 | 新 |
|---|---|
| `excalidrawAPI` prop | `onExcalidrawAPI`（参数可能为 `null`） |
| 入口 `restore()` | `restoreElements()` + `restoreAppState()` |
| `api.scrollToContent()` | 已删除；用 `api.setViewport({ target, fit })`（在 `api` 顶层） |

## 4. 用到的公开 API（只准用这些）

前端只允许依赖：`Excalidraw`、`onExcalidrawAPI`、`onChange`、`langCode`、`resetScene`、`updateScene`、`addFiles`、`getSceneElements`、`getAppState`、`getFiles`、`serializeAsJSON`、`restoreElements`、`restoreAppState`。

不要碰 `@excalidraw/*` 内部包（`element`/`common`/`history`）——它们随版本漂移，是升级时的主要破坏源。

Rust 侧只有三个能力：读写任意路径文本、草稿读写、命令行文件参数。全部在 `src-tauri/src/lib.rs`。

## 5. 构建期坑

1. **Vite 必须定义 `process.env.IS_PREACT`**，否则运行时报 `process is not defined`（Excalidraw 用它选 preact/react 构建）。
2. **Vite 8 不能用 `minify: "esbuild"`**：esbuild 已不是内置依赖，会报 `Failed to load transformWithEsbuild`。用 `minify: true`（Oxc）。
3. 发布构建慢是正常的：`lto = true` + `codegen-units = 1`。冷构建 ~3.5 分钟，改前端后重建 ~1.5 分钟（时间几乎全在 LTO 链接）。**改 UI 用 `pnpm tauri dev`，别反复打发布包。**

## 6. 运行时坑

1. **`renderTopRightUI` 在 0.18 不显示**（被塞进新的 editor-items 插槽）。工具栏用固定定位的 DOM 浮层实现，不要改回去。
2. **暗色主题下 canvas 内容会被整体反相**（旧版本），所以自定义 UI 不能放在 `.excalidraw` 容器里靠 CSS 变量继承——容器外拿不到 `--island-bg-color`，必须按 `appState.theme` 显式切色。
3. **`dragDropEnabled: false`**：Tauri 默认接管拖放会破坏 Excalidraw 的 HTML5 拖入，必须关。
4. **中文文本不是手绘体**：默认字体 Excalifont 无 CJK 字形，走系统回退；内置 `Xiaolai`（小赖）是 CJK 手写体，按 unicode-range 分片加载，所以首次显示会闪一下。
5. 字体全部打包在本地，**离线可用**；npm 包不含 Google 字体解析器（那是 `excalidraw-app` 的）。
6. emoji 是 canvas 彩色字形，不受主题色控制——这也是 §3 那个 bug 的根源。

## 7. 数据与生命周期

| 项 | 位置/机制 |
|---|---|
| 草稿 | `%APPDATA%\com.lunatic.draw\draft.excalidraw`，改动后 300ms 防抖写入 |
| 主题 | WebView2 的 `localStorage["lunatic-theme"]`；首次启动跟随系统 |
| 关窗 | `onCloseRequested` → `preventDefault` → 写草稿 → `win.destroy()`（需要 `core:window:allow-destroy`） |
| 启动 | 有命令行 `.excalidraw` 参数则打开该文件，否则恢复草稿 |
| 手动保存 | `Ctrl+S` → 已关联路径直接写，否则弹原生另存为 |
| 文件关联 | `bundle.fileAssociations`，仅安装包生效（NSIS） |

**`serializeAsJSON` 只保留 5 个 appState 字段**：`gridModeEnabled`、`gridSize`、`gridStep`、`lockedMultiSelections`、`viewBackgroundColor`。`theme`、`scrollX/scrollY/zoom` 全被剥离，所以这些必须单独持久化；恢复场景时也只回填这 5 个字段，避免 `restoreAppState` 的默认值把主题覆盖成 light。

## 8. 升级策略（重要）

**不追版本。** 只有四种情况才动：

1. 撞到上游已修的 bug（如 §3）；
2. WebView2/Chromium 破坏性变更（概率极低）；
3. 需要读别人发来的新版 `.excalidraw`；
4. 安全公告。

升级步骤：

```bash
pnpm add -E @excalidraw/excalidraw@<version>   # 永远写死版本，不加 ^
pnpm build                                     # tsc 会报出 API 破坏
pnpm tauri build --no-bundle
```

验收清单：打开一个 `.excalidraw`、粘一张截图、切暗色画个 emoji、`Ctrl+S`、点 X 再重开看草稿。

## 9. 上游死光的兜底

| 风险 | 兜底 |
|---|---|
| npm 包被删/下架 | `package.json` 写死版本 + `pnpm-lock.yaml` 已提交；必要时 `npm pack @excalidraw/excalidraw@<ver>` 存进 `vendor/` 并改成 `file:` 依赖 |
| 仓库关闭 | 无影响：我们不连 excalidraw.com，也不依赖其服务端 |
| 格式演进 | `restoreElements` 丢弃未知元素类型，不会崩；自己保存的文件永远可读 |
| 安全修复停止 | 只打开自己生成的文件，风险低 |

结论：上游死了不影响运行和重建，只影响"变得更好"。

## 9.5 图片模式（基于原生 `<Excalidraw>` 的独立批注室）

文件：`src/ImageRoom.tsx` + `src/ImageRoom.css`；挂载点在 `src/App.tsx`。

- **设计红线（用户明确要求，别再改回自绘画布）**：图片模式里**必须使用真正的 `<Excalidraw>` 实例**——所有工具、属性面板、手绘风、快捷键都与 Excalidraw 一致。**禁止**自己写 Canvas2D 箭头/文字/ops 绘制（旧提交 `0917abb` 曾因自造简化工具被否决并回滚）。
- **空态隔离**：进入图片模式时**忽略白板的一切元素**，只放当前这一张图（放在 `(0,0)`），白板留在背景里不被修改；只有用户主动点"写回白板"才会替换白板原元素（新 `fileId` + `addFiles` + `updateScene`）。
- **导出边界**：用公开函数 `exportScene({ type: "png", config: { x: img.x, y: img.y, width: img.width, height: img.height, fit: "none", position: "topLeft", origin: "canvas", padding: 0, scale: 1, frames: { name: false, outline: false, clip: false } } })`。这组参数保证导出尺寸**精确等于图片像素宽高**，超出图片边缘的标注自然被裁掉，不带白板背景和其他元素。
- **`next` 版本 API**：旧版 `exportToBlob` 已替换为公开的 `exportScene` / `exportToClipboard`。

## 10. 明确不做

- 自定义元素类型（需要 fork `@excalidraw/element`，升级成本不可控）
- 协作/账号/云存储（本地优先，草稿即全部状态）
- 遥测、自动更新、单实例
- 重写画布或换引擎（Plait/tldraw/自研都比这贵）
