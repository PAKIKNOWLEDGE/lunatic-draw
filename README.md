# LunaticDraw

把 Excalidraw 装进一个本地桌面壳：无限画布、手绘风、截图直接 `Ctrl+V` 粘贴、`.excalidraw` 文件双击打开。

- 前端：[Excalidraw](https://github.com/excalidraw/excalidraw)（MIT，npm 包 `@excalidraw/excalidraw`）
- 外壳：[Tauri 2](https://tauri.app)（Rust + WebView2，无 Electron）
- 不加载 excalidraw.com，不包含任何追踪；所有数据在本机

## 功能

| 功能 | 说明 |
|---|---|
| 画布 | Excalidraw 全部编辑能力（形状、箭头绑定、手绘、文本、图片、Frame、Mermaid、导出 PNG/SVG） |
| 截图粘贴 | `Win+Shift+S` → `Ctrl+V`，图片落在鼠标位置 |
| 打开/保存 | 原生文件对话框，`.excalidraw` JSON；`Ctrl+S` 保存 |
| 文件关联 | 安装后双击 `.excalidraw` 直接打开 |
| 界面语言 | 中文（`langCode="zh-CN"`） |

## 开发

要求：Node 24+、pnpm 11+、Rust 1.95+（Windows 需 WebView2，Win10/11 自带）。

```bash
pnpm install
pnpm tauri dev
```

国内网络：npm 用 `registry.npmmirror.com`，cargo 用 USTC 稀疏索引（`~/.cargo/config.toml` 里 `[source.crates-io] replace-with = "ustc"`）。

## 构建

```bash
pnpm tauri build          # 产出 NSIS 安装包
pnpm tauri build --no-bundle   # 只出 exe，跳过打包器
```

产物：`src-tauri/target/release/bundle/nsis/`、`src-tauri/target/release/lunaticdraw.exe`。

## 结构

```
src/App.tsx            Excalidraw 挂载、打开/保存、Ctrl+S
src-tauri/src/lib.rs   read_text_file / write_text_file / initial_file 三个命令
src-tauri/tauri.conf.json  窗口、文件关联、打包配置
```

## 许可

本项目 MIT。第三方组件许可见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)；分发二进制时请随附 Excalidraw 的 MIT 许可文本。
