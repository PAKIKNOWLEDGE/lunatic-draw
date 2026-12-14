import { useCallback, useEffect, useRef, useState } from "react";
import { Excalidraw, restore, serializeAsJSON } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import "@excalidraw/excalidraw/index.css";
import "./App.css";

const FILTERS = [{ name: "Excalidraw", extensions: ["excalidraw"] }];

export default function App() {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const filePathRef = useRef<string | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  const loadScene = useCallback(async (path: string) => {
    const api = apiRef.current;
    if (!api) return;
    const text = await invoke<string>("read_text_file", { path });
    const scene = restore(JSON.parse(text) as Parameters<typeof restore>[0], null, null);
    api.resetScene();
    api.updateScene({
      elements: scene.elements,
      appState: {
        viewBackgroundColor: scene.appState.viewBackgroundColor,
        gridSize: scene.appState.gridSize,
        theme: scene.appState.theme,
      },
    });
    const files = Object.values(scene.files ?? {});
    if (files.length > 0) api.addFiles(files);
    api.scrollToContent(scene.elements, { fitToContent: true });
    filePathRef.current = path;
  }, []);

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
    if (typeof path === "string") await loadScene(path);
  }, [loadScene]);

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
      if (path) await loadScene(path);
    })();
  }, [loadScene]);

  return (
    <div className="lunatic-shell">
      <Excalidraw
        langCode="zh-CN"
        excalidrawAPI={(api) => {
          apiRef.current = api;
          setTheme(api.getAppState().theme);
        }}
        onChange={(_elements, appState) =>
          setTheme((prev) => (prev === appState.theme ? prev : appState.theme))
        }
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
