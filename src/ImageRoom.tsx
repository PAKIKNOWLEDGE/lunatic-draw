import { useCallback, useEffect, useRef, useState } from "react";
import {
  Excalidraw,
  exportScene,
  getNonDeletedElements,
  restoreElements,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import "@excalidraw/excalidraw/index.css";
import "./ImageRoom.css";

export interface ImageRoomInput {
  name: string;
  dataUrl: string;
}

export interface ImageRoomProps {
  input: ImageRoomInput;
  theme: "light" | "dark";
  sourceElementId?: string;
  onClose: () => void;
  onSwitchImage: (input: ImageRoomInput) => void;
  onWriteBack: (elementId: string, blob: Blob) => Promise<void>;
}

type SceneElement = NonNullable<Parameters<typeof restoreElements>[0]>[number];
type ExportConfig = Extract<Parameters<typeof exportScene>[0], { type: "png" }>["config"];

const IMAGE_FILTERS = [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"] }];

async function fileToDataUrl(blob: Blob): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
  return promise;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  const { promise, resolve, reject } = Promise.withResolvers<HTMLImageElement>();
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error("无法解码图片"));
  img.src = src;
  return promise;
}

export async function pathToImageRoomInput(path: string): Promise<ImageRoomInput> {
  const dataUrl = await invoke<string>("read_image_data_url", { path });
  return { name: path.split(/[\\/]/).pop() ?? "image", dataUrl };
}

export async function fileToImageRoomInput(file: File): Promise<ImageRoomInput> {
  return { name: file.name, dataUrl: await fileToDataUrl(file) };
}

export async function dataUrlToImageRoomInput(dataUrl: string): Promise<ImageRoomInput> {
  return { name: "图片", dataUrl };
}

async function hashString(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes)).slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function buildScene(input: ImageRoomInput): Promise<{
  element: SceneElement;
  file: Parameters<ExcalidrawImperativeAPI["addFiles"]>[0][number];
}> {
  const img = await loadImage(input.dataUrl);
  const fileId = await hashString(input.dataUrl);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const skeleton = {
    id: `board-img-${Date.now()}`,
    type: "image" as const,
    x: 0,
    y: 0,
    width,
    height,
    fileId,
    status: "saved" as const,
    scale: [1, 1] as [number, number],
    crop: null,
  };
  return {
    element: skeleton as SceneElement,
    file: {
      id: fileId,
      dataURL: input.dataUrl,
      mimeType: (input.dataUrl.slice(5, input.dataUrl.indexOf(";")) || "image/png"),
      created: Date.now(),
    } as Parameters<ExcalidrawImperativeAPI["addFiles"]>[0][number],
  };
}

export default function ImageRoom({ input, theme, sourceElementId, onClose, onSwitchImage, onWriteBack }: ImageRoomProps) {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const imageIdRef = useRef<string>("");
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2000);
    return () => clearTimeout(t);
  }, [toast]);

  const mountScene = useCallback(async (targetInput: ImageRoomInput) => {
    const api = apiRef.current;
    if (!api) return;
    const { element, file } = await buildScene(targetInput);
    const restored = restoreElements([element], null);
    const imgEl = restored[0];
    imageIdRef.current = imgEl.id;

    api.resetScene();
    api.addFiles([file]);
    api.updateScene({
      elements: restored,
      appState: {
        viewBackgroundColor: "#ffffff",
        theme,
        // Keep arrows/text fully editable without locking anything.
        selectedElementIds: {},
      },
    });

    // Fit the image in the visible area (leave room for top toolbar & right panel).
    requestAnimationFrame(() => {
      api.setViewport({
        target: { x: 0, y: 0, width: imgEl.width, height: imgEl.height },
        fit: "contain",
        offsets: { top: 90, bottom: 80, left: 220, right: 260 },
      });
    });
  }, [theme]);

  // 只跟随主题，不重挂场景，避免抹掉正在画的批注。
  useEffect(() => {
    apiRef.current?.updateScene({ appState: { theme } });
  }, [theme]);

  const switchImage = useCallback(async (nextInput: ImageRoomInput) => {
    onSwitchImage(nextInput);
  }, [onSwitchImage]);

  const currentInputRef = useRef(input);
  useEffect(() => {
    if (currentInputRef.current === input) return;
    currentInputRef.current = input;
    void mountScene(input);
  }, [input, mountScene]);

  const renderExportBlob = useCallback(async (): Promise<Blob | null> => {
    const api = apiRef.current;
    if (!api) return null;
    const elements = getNonDeletedElements(api.getSceneElements());
    const imgEl = elements.find((el) => el.id === imageIdRef.current);
    if (!imgEl) return null;
    const state = api.getAppState();

    // Export strictly the image's own axis-aligned bounding box, at native scale (scale: 1),
    // preserving what the user sees on screen (theme-matched colors, light background removed).
    return exportScene({
      type: "png",
      data: {
        elements,
        appState: { viewBackgroundColor: state.viewBackgroundColor, exportBackground: true } as Parameters<typeof exportScene>[0]["data"]["appState"],
        files: api.getFiles(),
      },
      config: {
        theme: state.theme,
        canvasBackgroundColor: state.viewBackgroundColor || "#ffffff",
        x: imgEl.x,
        y: imgEl.y,
        width: imgEl.width,
        height: imgEl.height,
        fit: "none",
        position: "topLeft",
        origin: "canvas",
        padding: 0,
        scale: 1,
        frames: { name: false, outline: false, clip: false },
      } as ExportConfig,
    });
  }, []);

  const exportPng = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await renderExportBlob();
      if (!blob) return;
      const target = await saveDialog({
        defaultPath: `${input.name.replace(/\.[^.]+$/, "") || "image"}-annotated.png`,
        filters: [{ name: "PNG 图片", extensions: ["png"] }],
      });
      if (!target) return;
      const path = target.toLowerCase().endsWith(".png") ? target : `${target}.png`;
      const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
      await invoke("write_binary_file", { path, contents: bytes });
      setToast("已导出 PNG");
    } catch (err) {
      setToast(`导出失败：${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const copyPng = async () => {
    try {
      const blob = await renderExportBlob();
      if (!blob) return;
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setToast("已复制到剪贴板");
    } catch (err) {
      setToast(`复制失败：${String(err)}`);
    }
  };

  const openLocalImage = async () => {
    const path = await openDialog({ multiple: false, filters: IMAGE_FILTERS });
    if (typeof path === "string") await switchImage(await pathToImageRoomInput(path));
  };

  // Paste a screenshot to replace the base image inside Image Room
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            e.stopPropagation();
            void fileToImageRoomInput(file).then(switchImage);
          }
          return;
        }
      }
    };
    window.addEventListener("paste", onPaste, true);
    return () => window.removeEventListener("paste", onPaste, true);
  }, [switchImage]);

  // Prevent keys from reaching the background whiteboard; keep Esc to close.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const activeTag = (document.activeElement as HTMLElement)?.tagName;
        const inTextEditing = activeTag === "TEXTAREA" || activeTag === "INPUT";
        if (!inTextEditing) {
          e.stopPropagation();
          onClose();
        }
        return;
      }
      // Only stop propagation at window in the capture phase if it's not a normal Excalidraw shortcut
      // handled inside its own container (Excalidraw listens on its container by default when handleKeyboardGlobally=false).
      if (e.key === "Delete" || e.key === "Backspace" || ((e.ctrlKey || e.metaKey) && ["s", "o"].includes(e.key.toLowerCase()))) {
        const activeTag = (document.activeElement as HTMLElement)?.tagName;
        if (activeTag !== "TEXTAREA" && activeTag !== "INPUT") {
          if ((e.ctrlKey || e.metaKey) && ["s", "o"].includes(e.key.toLowerCase())) {
            e.preventDefault();
          }
          e.stopPropagation();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div className="image-room">
      <Excalidraw
        langCode="zh-CN"
        theme={theme}
        handleKeyboardGlobally={false}
        onExcalidrawAPI={(api) => {
          if (!api) return;
          const isFirstMount = apiRef.current !== api;
          apiRef.current = api;
          if (isFirstMount) void mountScene(input);
        }}
      />
      <div className={`image-room-bar${theme === "dark" ? " image-room-bar--dark" : ""}`}>
        <button type="button" onClick={() => void openLocalImage()}>换图</button>
        {sourceElementId && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const blob = await renderExportBlob();
                if (blob) await onWriteBack(sourceElementId, blob);
              } catch (err) {
                setToast(`写回失败：${String(err)}`);
              } finally {
                setBusy(false);
              }
            }}
          >
            写回白板
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void copyPng()}>复制图片</button>
        <button type="button" className="image-room-primary" disabled={busy} onClick={() => void exportPng()}>导出 PNG</button>
        <button type="button" onClick={onClose}>关闭 Esc</button>
      </div>
      {toast && <div className="image-room-toast">{toast}</div>}
    </div>
  );
}
