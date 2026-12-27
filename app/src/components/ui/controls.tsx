"use client";
/** Shared controls use the Terminal theme while preserving Radix focus behavior. */
import { useTranslation } from "react-i18next";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Dialog as DialogRoot,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "./dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "./alert-dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./tooltip";
import { Button } from "./button";
import { Alert } from "./alert";
import { IconX, IconSun, IconMoon } from "@tabler/icons-react";
import { errorText } from "@/lib/api";

/** Give icon-only actions one accessible name and a consistent keyboard tooltip. */
export function IconButton({
  label,
  children,
  className = "",
  side = "top",
  ...props
}: ComponentProps<typeof Button> & {
  label: string;
  side?: "top" | "right" | "bottom" | "left";
}) {
  return (
    <TooltipProvider delayDuration={400}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-label={label}
            className={`icon-button ${className}`}
            {...props}
          >
            {children}
          </Button>
        </TooltipTrigger>

        <TooltipContent side={side} sideOffset={6}>
          {label}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** Keep form overlays modal, keyboard reachable and attached to their opening control. */
export function Dialog({
  title,
  description,
  onClose,
  children,
  className = "",
  busy = false,
  restoreFocus = () => true,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  busy?: boolean;
  restoreFocus?: () => boolean;
}) {
  const { t: tr } = useTranslation();

  const returnFocus = useRef<HTMLElement | null>(
    typeof document === "undefined"
      ? null
      : (document.activeElement as HTMLElement),
  );
  return (
    <DialogRoot
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className={`dialog-content ${className}`}
        {...(!description ? { "aria-describedby": undefined } : {})}
        onOpenAutoFocus={(event) => {
          // Begin at the form, avoiding an automatically opened close-button tooltip.
          event.preventDefault();
          const content = event.currentTarget as HTMLElement;
          const field = content.querySelector<HTMLElement>(
            "input:not(:disabled), select:not(:disabled), textarea:not(:disabled)",
          );
          (field ?? content).focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (restoreFocus() && returnFocus.current?.isConnected)
            returnFocus.current.focus();
        }}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <header className="dialog-header">
          <DialogTitle>{title}</DialogTitle>
          <IconButton
            label={tr("Close {{title}}", { title })}
            disabled={busy}
            onClick={onClose}
          >
            <IconX size={16} />
          </IconButton>
        </header>
        {description && (
          <DialogDescription className="dialog-description">
            {description}
          </DialogDescription>
        )}
        {children}
      </DialogContent>
    </DialogRoot>
  );
}

type Confirmation = {
  title: string;
  description: string;
  label: string;
  action: () => Promise<void>;
};

/** Confirm destructive operations before calling the API; keep failures visible in the same dialog. */
export function useConfirmation() {
  const { t: tr } = useTranslation();

  const [request, setRequest] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cancel = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const submitting = useRef(false);
  /** Execute one confirmed operation and retain its context when the server rejects it. */
  async function run() {
    if (!request || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await request.action();
      setRequest(null);
    } catch (error) {
      setError(errorText(error));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return {
    confirm: (value: Confirmation) => {
      returnFocus.current = document.activeElement as HTMLElement;
      setError("");
      setRequest(value);
    },
    dialog: (
      <AlertDialog
        open={!!request}
        onOpenChange={(open) => {
          if (!open && !busy) setRequest(null);
        }}
      >
        <AlertDialogContent
          className="dialog-content confirm-dialog"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (returnFocus.current?.isConnected) returnFocus.current.focus();
            else
              document
                .querySelector<HTMLButtonElement>(
                  '.primary-navigation button[aria-current="page"]',
                )
                ?.focus();
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancel.current?.focus();
          }}
          onEscapeKeyDown={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          <AlertDialogTitle>{request?.title}</AlertDialogTitle>
          <AlertDialogDescription className="dialog-description">
            {request?.description}
          </AlertDialogDescription>
          {error && (
            <Alert variant="destructive" className="error-bar">
              {error}
            </Alert>
          )}
          <AlertDialogFooter className="dialog-actions">
            <AlertDialogCancel ref={cancel} disabled={busy}>
              {tr("Cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                void run();
              }}
            >
              {busy ? tr("Processing…") : request?.label}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    ),
  };
}

type ThemePreference = "system" | "light" | "dark";
type Design = "original" | "paper-and-ink";

/** Keep the saved choice separate from the palette used by the quick toggle. */
export function useTheme() {
  const [design, setDesign] = useState<Design>("original");
  const [preference, setPreference] = useState<ThemePreference>("light");
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const saved = document.documentElement.dataset.preference;
    if (document.documentElement.dataset.design === "paper-and-ink")
      setDesign("paper-and-ink");
    setPreference(saved === "system" || saved === "dark" ? saved : "light");
    setDark(document.documentElement.dataset.theme === "dark");
  }, []);
  /** Update theme consumers without replacing the user's system preference. */
  function renderTheme(next: boolean) {
    document.documentElement.dataset.theme = next ? "dark" : "light";
    setDark(next);
  }
  useEffect(() => {
    if (preference !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    /** Follow OS changes only until a fixed palette is selected. */
    function sync() {
      renderTheme(media.matches);
    }
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [preference]);
  /** Apply the choice immediately, even when the browser blocks local storage. */
  function applyTheme(theme: ThemePreference) {
    document.documentElement.dataset.preference = theme;
    setPreference(theme);
    if (theme !== "system") renderTheme(theme === "dark");
    try {
      localStorage.setItem("swartz-theme", theme);
    } catch {
      /* Appearance remains usable when storage is unavailable. */
    }
  }
  /** Switch the visual design independently of the light/dark preference. */
  function applyDesign(value: string) {
    const next = value === "paper-and-ink" ? value : "original";
    document.documentElement.dataset.design = next;
    setDesign(next);
    try {
      localStorage.setItem("swartz-design", next);
    } catch {
      /* Keep the active design for this page when persistence is blocked. */
    }
  }
  return { dark, preference, applyTheme, design, applyDesign };
}

/** Let visitors switch themes before signing in. */
export function ThemeButton({ dark, applyTheme }: ReturnType<typeof useTheme>) {
  const { t: tr } = useTranslation();

  return (
    <IconButton
      label={dark ? tr("Switch to light mode") : tr("Switch to dark mode")}
      onClick={() => applyTheme(dark ? "light" : "dark")}
    >
      {dark ? <IconSun size={17} /> : <IconMoon size={17} />}
    </IconButton>
  );
}
