"use client";
/** Edit display metadata separately from the image bytes and the embedded drawing scene. */
import { isFileUrl } from "../../../lib/files.ts";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Dialog } from "@/components/ui/controls";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import type { NoteImage } from "./images";

/** A plain image keeps its original pixels when the display width changes. */
export function ImageDialog({
  image,
  onApply,
  onDraw,
  onClose,
}: {
  image: NoteImage;
  onApply: (value: NoteImage) => void;
  onDraw: () => void;
  onClose: () => void;
}) {
  const { t: tr } = useTranslation();

  const [alt, setAlt] = useState(image.alt);
  const [width, setWidth] = useState(String(image.width ?? ""));
  const [align, setAlign] = useState(image.align ?? "");
  const [error, setError] = useState("");
  return (
    <Dialog title={tr("Image")} onClose={onClose}>
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          try {
            onApply({
              ...image,
              alt,
              width: width ? Number(width) : undefined,
              align: (align as NoteImage["align"]) || undefined,
            });
          } catch (error) {
            setError(
              error instanceof Error
                ? error.message
                : tr("Unable to update the image."),
            );
          }
        }}
      >
        <img
          className="mx-auto max-h-[40dvh] max-w-full object-contain"
          src={image.src}
          alt={alt}
          referrerPolicy="no-referrer"
        />
        <label>
          {tr("Alternative text")}
          <Input value={alt} onChange={(event) => setAlt(event.target.value)} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            {tr("Width (px)")}
            <Input
              type="number"
              min="1"
              placeholder={tr("Automatic")}
              value={width}
              onChange={(event) => setWidth(event.target.value)}
            />
          </label>
          <label>
            {tr("Alignment")}
            <NativeSelect
              value={align}
              onChange={(event) => setAlign(event.target.value)}
            >
              <NativeSelectOption value="">{tr("Default")}</NativeSelectOption>
              <NativeSelectOption value="left">{tr("Left")}</NativeSelectOption>
              <NativeSelectOption value="center">
                {tr("Center")}
              </NativeSelectOption>
              <NativeSelectOption value="right">
                {tr("Right")}
              </NativeSelectOption>
            </NativeSelect>
          </label>
        </div>
        {error && <Alert variant="destructive">{error}</Alert>}
        <div className="dialog-actions">
          {image.title === "Excalidraw" &&
            (isFileUrl(image.src) ||
              image.src.startsWith("data:image/png;base64,")) && (
              <Button variant="outline" type="button" onClick={onDraw}>
                {tr("Edit drawing")}
              </Button>
            )}
          <Button variant="outline" type="button" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button variant="outline" type="submit">
            {tr("Apply")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
