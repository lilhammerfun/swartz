"use client";
/** Load the canvas only for an explicit drawing action. PNG scene metadata lets the
 * note show a regular image without loading Excalidraw every time it opens. */
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { Dialog } from "@/components/ui/controls";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { imageData, type NoteImage } from "./images";

type DrawingTools = typeof import("@excalidraw/excalidraw");

/** Never replace an existing drawing when loading or exporting its scene fails. */
export default function DrawingDialog({
  image,
  onApply,
  onClose,
}: {
  image?: NoteImage;
  onApply: (value: NoteImage) => void;
  onClose: () => void;
}) {
  const { t: tr, i18n } = useTranslation();

  const [canvas, setCanvas] = useState<{
    tools: DrawingTools;
    initial?: ExcalidrawInitialDataState;
  }>();
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let disposed = false;
    /** Source drawings are local PNGs produced by this editor. */
    async function load() {
      if (process.env.NODE_ENV === "production")
        Object.assign(window, { EXCALIDRAW_ASSET_PATH: "/excalidraw/" });
      const tools = await import("@excalidraw/excalidraw");
      const initial = image
        ? await tools.loadFromBlob(
            await (await fetch(image.src)).blob(),
            null,
            null,
          )
        : undefined;
      if (!disposed) setCanvas({ tools, initial });
    }
    load().catch(() => {
      if (!disposed)
        setError(tr("Unable to open the drawing. Close and try again."));
    });
    return () => {
      disposed = true;
    };
  }, [image]);
  /** Embed the scene and its preview in a single portable file, with no remote upload. */
  async function apply() {
    if (!canvas || !api.current) return;
    const elements = api.current.getSceneElements();
    if (!elements.length) {
      setError(tr("Add a shape or text before inserting the drawing."));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const file = await canvas.tools.exportToBlob({
        elements,
        files: api.current.getFiles(),
        appState: {
          ...api.current.getAppState(),
          exportBackground: true,
          exportWithDarkMode: false,
          exportEmbedScene: true,
        },
        mimeType: "image/png",
        exportPadding: 16,
      });
      onApply({
        ...image,
        src: await imageData(file),
        title: "Excalidraw",
        alt: image?.alt ?? tr("Drawing"),
      });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : tr("Unable to save the drawing."),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={image ? tr("Edit drawing") : tr("New drawing")}
      busy={busy}
      onClose={onClose}
      className="note-drawing"
    >
      <div className="min-h-0">
        {canvas ? (
          <canvas.tools.Excalidraw
            langCode={i18n.language}
            initialData={canvas.initial}
            excalidrawAPI={(instance) => {
              api.current = instance;
            }}
            theme={
              document.documentElement.dataset.theme === "dark"
                ? "dark"
                : "light"
            }
            UIOptions={{
              canvasActions: {
                saveToActiveFile: false,
                export: false,
                loadScene: false,
              },
            }}
          />
        ) : (
          !error && (
            <Skeleton
              className="h-full w-full"
              aria-label={tr("Loading drawing editor")}
            />
          )
        )}
      </div>
      <div>
        {error && <Alert variant="destructive">{error}</Alert>}
        <div className="dialog-actions">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button
            variant="outline"
            disabled={!canvas || busy}
            aria-busy={busy}
            onClick={apply}
          >
            {image ? tr("Apply") : tr("Insert drawing")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
