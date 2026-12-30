"use client";
/** Hand a private selection to a workspace-level editor that survives removal
 * of the floating toolbar. Never put the draft or the source ID in a URL. */
import dynamic from "next/dynamic";
import { createContext, useContext, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { IconShare } from "@tabler/icons-react";
import { IconButton } from "@/components/ui/controls";
import type { Publication } from "./api";

const PublishDialog = dynamic(() => import("./PublishDialog"));
const Share = createContext<((draft: Publication) => void) | null>(null);

/** Load community forms only for an explicit share or new discussion. */
export function ShareProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState<Publication>();
  return (
    <Share.Provider value={setDraft}>
      {children}
      {draft && (
        <PublishDialog draft={draft} onClose={() => setDraft(undefined)} />
      )}
    </Share.Provider>
  );
}

/** Signed-in routes share a single publication draft for every source. */
export function useShare() {
  return useContext(Share);
}

/** Copy only the current selection, note or chapter and dismiss selection UI. */
export function ShareButton({
  title,
  markdown,
  onOpen,
}: {
  title?: string;
  markdown: string;
  onOpen?: () => void;
}) {
  const open = useShare();
  const { t: tr } = useTranslation();
  if (!open || !markdown.trim()) return null;
  return (
    <IconButton
      label={tr("Share to community")}
      onClick={() => {
        open({ title, markdown });
        onOpen?.();
        window.getSelection()?.removeAllRanges();
      }}
    >
      <IconShare />
    </IconButton>
  );
}
