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

export default function App() {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const filePathRef = useRef<string | null>(null);
  const pendingSceneRef = useRef<string | null>(null);
  const draftTimerRef = useRef<number | undefined>(undefined);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  const applyScene = useCallback((text: string) => {
    const api = apiRef.current;
    if (!api) {
      pendingSceneRef.current = text;
      return;
    }
    const scene = JSON.parse(text) as ExcalidrawInitialDataState;
    api.resetScene();
    api.updateScene({
      elements: restoreElements(scene.elements, null),
      appState: restoreAppState(scene.appState, null),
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
        onExcalidrawAPI={(api) => {
          if (!api) return;
          apiRef.current = api;
          setTheme(api.getAppState().theme);
          if (pendingSceneRef.current) {
            const text = pendingSceneRef.current;
            pendingSceneRef.current = null;
            applyScene(text);
          }
        }}
        onChange={(_elements, appState) => {
          setTheme((prev) => (prev === appState.theme ? prev : appState.theme));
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
