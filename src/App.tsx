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
import ImageRoom, { fileToImageRoomInput, pathToImageRoomInput } from "./ImageRoom";
import type { ImageRoomInput } from "./ImageRoom";
import "@excalidraw/excalidraw/index.css";
import "./App.css";

const FILTERS = [{ name: "Excalidraw", extensions: ["excalidraw"] }];
const IMAGE_FILTERS = [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"] }];
const DRAFT_DELAY = 300;
const THEME_KEY = "lunatic-theme";

type Theme = "light" | "dark";

function readTheme(): Theme {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
  return promise;
}

async function hashDataUrl(dataUrl: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(dataUrl));
  return Array.from(new Uint8Array(bytes)).slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export default function App() {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const filePathRef = useRef<string | null>(null);
  const pendingSceneRef = useRef<string | null>(null);
  const draftTimerRef = useRef<number | undefined>(undefined);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const themeRef = useRef<Theme>(theme);
  const [room, setRoom] = useState<{ input: ImageRoomInput; sourceElementId?: string } | null>(null);
  const roomRef = useRef(room);
  roomRef.current = room;
  const [hasSingleImageSelected, setHasSingleImageSelected] = useState(false);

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

  const openImageRoom = useCallback(async () => {
    const path = await openDialog({ multiple: false, directory: false, filters: IMAGE_FILTERS });
    if (typeof path === "string") {
      setRoom({ input: await pathToImageRoomInput(path) });
    }
  }, []);

  const openSelectedInRoom = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const state = api.getAppState();
    const selected = api.getSceneElements().filter((el) => state.selectedElementIds[el.id]);
    const el = selected.length === 1 && selected[0].type === "image" ? selected[0] : null;
    if (!el || el.type !== "image" || !el.fileId) return;
    const file = api.getFiles()[el.fileId];
    if (!file) return;
    setRoom({
      input: { name: `${el.id}.png`, dataUrl: file.dataURL },
      sourceElementId: el.id,
    });
  }, []);

  const handleWriteBack = useCallback(async (elementId: string, blob: Blob) => {
    const api = apiRef.current;
    if (!api) return;
    const dataUrl = (await blobToDataUrl(blob)) as Parameters<typeof api.addFiles>[0][number]["dataURL"];
    const id = (await hashDataUrl(dataUrl)) as Parameters<typeof api.addFiles>[0][number]["id"];
    api.addFiles([{ id, dataURL: dataUrl, mimeType: "image/png", created: Date.now() }]);
    const next = api.getSceneElements().map((el) =>
      el.id === elementId && el.type === "image"
        ? { ...el, fileId: id, status: "saved" as const, crop: null }
        : el,
    );
    api.updateScene({ elements: next });
    await saveDraft();
    setRoom(null);
  }, [saveDraft]);

  const handleSwitchImage = useCallback(async (input: ImageRoomInput) => {
    setRoom({ input });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (roomRef.current) return;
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

  const handleDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (roomRef.current) return;
    const files = Array.from(e.dataTransfer.files);
    const imgFile = files.find((f) => f.type.startsWith("image/"));
    if (imgFile) {
      setRoom({ input: await fileToImageRoomInput(imgFile) });
      return;
    }
    for (const f of files) {
      if (f.name.toLowerCase().endsWith(".excalidraw")) {
        applyScene(await f.text());
      }
    }
  }, [applyScene]);

  return (
    <div
      className="lunatic-shell"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => void handleDrop(e)}
    >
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
          const ids = Object.entries(appState.selectedElementIds ?? {})
            .filter(([, v]) => v)
            .map(([k]) => k);
          const els = apiRef.current?.getSceneElements() ?? [];
          const singleImage = ids.length === 1 && els.find((e) => e.id === ids[0])?.type === "image";
          setHasSingleImageSelected((prev) => (prev === singleImage ? prev : singleImage));
          onSceneChange();
        }}
      />
      <div className={`lunatic-toolbar${theme === "dark" ? " lunatic-toolbar--dark" : ""}`}>
        {hasSingleImageSelected && (
          <button type="button" onClick={openSelectedInRoom}>
            批注图片
          </button>
        )}
        <button type="button" onClick={() => void openImageRoom()}>
          图片模式
        </button>
        <button type="button" onClick={() => void open()}>
          打开
        </button>
        <button type="button" onClick={() => void save()}>
          保存
        </button>
      </div>
      {room && (
        <ImageRoom
          input={room.input}
          theme={theme}
          sourceElementId={room.sourceElementId}
          onClose={() => setRoom(null)}
          onSwitchImage={(input) => void handleSwitchImage(input)}
          onWriteBack={handleWriteBack}
        />
      )}
    </div>
  );
}
