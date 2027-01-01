"use client";
/** A single workspace-level dialog handles discovery, thread actions and
 * whole-book sharing. It receives only a source, never a fragment of text. */
import dynamic from "next/dynamic";
import { createContext, useContext, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { IconShare } from "@tabler/icons-react";
import { IconButton } from "@/components/ui/controls";
import type { Source } from "./api";

const PublishDialog = dynamic(() => import("./PublishDialog"));
const Share = createContext<((source?: Source) => void) | null>(null);

/** Distinguish the closed state from opening the picker without a source. */
export function ShareProvider({ children }: { children: ReactNode }) {
  const [source, setSource] = useState<Source | null>();
  return (
    <Share.Provider value={(value) => setSource(value ?? null)}>
      {children}
      {source !== undefined && (
        <PublishDialog initial={source} onClose={() => setSource(undefined)} />
      )}
    </Share.Provider>
  );
}

/** Guests never mount the private publisher. */
export function useShare() {
  return useContext(Share);
}

/** A section button still publishes the selected edition in its entirety. */
export function ShareButton({ source }: { source: Source }) {
  const { t: tr } = useTranslation();
  const open = useShare();
  return open ? (
    <IconButton
      label={
        source.kind === "textbook"
          ? tr("Share entire textbook")
          : tr("Share conversation")
      }
      onClick={() => open(source)}
    >
      <IconShare />
    </IconButton>
  ) : null;
}
