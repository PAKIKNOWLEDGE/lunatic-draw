import { useCallback, useEffect, useRef, useState } from "react";
import {
  Excalidraw,
  restoreAppState,
  restoreElements,
  serializeAsJSON,
} from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from "@excalidraw/excalidraw/types";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import "@excalidraw/excalidraw/index.css";
import "./App.css";

const FILTERS = [{ name: "Excalidraw", extensions: ["excalidraw"] }];
const DRAFT_DELAY = 300;
const THEME_KEY = "lunatic-theme";

type Theme = "light" | "dark";

function readTheme(): Theme {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export default function App() {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const filePathRef = useRef<string | null>(null);
  const pendingSceneRef = useRef<string | null>(null);
  const draftTimerRef = useRef<number | undefined>(undefined);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const themeRef = useRef<Theme>(theme);

  const applyScene = useCallback((text: string) => {
    const api = apiRef.current;
    if (!api) {
      pendingSceneRef.current = text;
      return;
    }
    const scene = JSON.parse(text) as ExcalidrawInitialDataState;
    const restored = restoreAppState(scene.appState, null);
    api.resetScene();
    api.updateScene({
      elements: restoreElements(scene.elements, null),
      appState: {
        viewBackgroundColor: restored.viewBackgroundColor,
        gridSize: restored.gridSize,
        gridModeEnabled: restored.gridModeEnabled,
        gridStep: restored.gridStep,
      },
    });
    const files = Object.values(scene.files ?? {});
    if (files.length > 0) api.addFiles(files);
  }, []);

  const saveDraft = useCallback(async () => {
    const api = apiRef.current;
    if (!api) return;
    const json = serializeAsJSON(api.getSceneElements(), api.getAppState(), api.getFiles(), "local");
    await invoke("write_draft", { contents: json });
  }, []);

  const loadFile = useCallback(
    async (path: string) => {
      const text = await invoke<string>("read_text_file", { path });
      applyScene(text);
      filePathRef.current = path;
    },
    [applyScene],
  );

  const saveToPath = useCallback(async (path: string) => {
    const api = apiRef.current;
    if (!api) return;
    const json = serializeAsJSON(api.getSceneElements(), api.getAppState(), api.getFiles(), "local");
    await invoke("write_text_file", { path, contents: json });
    filePathRef.current = path;
  }, []);

  const save = useCallback(async () => {
    const path = filePathRef.current;
    if (path) return saveToPath(path);
    const target = await saveDialog({ defaultPath: "drawing.excalidraw", filters: FILTERS });
    if (target) await saveToPath(target);
  }, [saveToPath]);

  const open = useCallback(async () => {
    const path = await openDialog({ multiple: false, directory: false, filters: FILTERS });
    if (typeof path === "string") await loadFile(path);
  }, [loadFile]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopPropagation();
        void save();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [save]);

  useEffect(() => {
    void (async () => {
      const path = await invoke<string | null>("initial_file");
      if (path) return loadFile(path);
      const draft = await invoke<string | null>("read_draft");
      if (draft) applyScene(draft);
    })();
  }, [applyScene, loadFile]);

  useEffect(() => {
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    void win
      .onCloseRequested(async (event) => {
        event.preventDefault();
        clearTimeout(draftTimerRef.current);
        await saveDraft();
        await win.destroy();
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => unlisten?.();
  }, [saveDraft]);

  const onSceneChange = useCallback(() => {
    clearTimeout(draftTimerRef.current);
    draftTimerRef.current = window.setTimeout(() => void saveDraft(), DRAFT_DELAY);
  }, [saveDraft]);

  return (
    <div className="lunatic-shell">
      <Excalidraw
        langCode="zh-CN"
        theme={theme}
        onExcalidrawAPI={(api) => {
          if (!api) return;
          apiRef.current = api;
          if (pendingSceneRef.current) {
            const text = pendingSceneRef.current;
            pendingSceneRef.current = null;
            applyScene(text);
          }
        }}
        onChange={(_elements, appState) => {
          if (appState.theme !== themeRef.current) {
            themeRef.current = appState.theme;
            setTheme(appState.theme);
            localStorage.setItem(THEME_KEY, appState.theme);
          }
          onSceneChange();
        }}
      />
      <div className={`lunatic-toolbar${theme === "dark" ? " lunatic-toolbar--dark" : ""}`}>
        <button type="button" onClick={() => void open()}>
          打开
        </button>
        <button type="button" onClick={() => void save()}>
          保存
        </button>
      </div>
    </div>
  );
}
