"use client";
/** Layout for project notes, textbooks and subthreads beside the primary workspace. */
import { useTranslation } from "react-i18next";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Separator } from "@/components/ui/separator";
import { dragWidth } from "@/lib/drag-width";
import { IconButton } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import {
  IconArrowsMinimize,
  IconBook2,
  IconMessageCircle,
  IconBrandWikipedia,
  IconLayoutRows,
  IconPlus,
  IconArrowsMaximize,
  IconX,
} from "@tabler/icons-react";
import type { Tab } from "@/lib/types";

const tabIcons = {
  empty: IconPlus,
  note: IconBrandWikipedia,
  thread: IconMessageCircle,
  textbook: IconBook2,
};

// Separate entry and release distances in CSS pixels prevent jitter around the snap point.
const snapDistance = 48;
const releaseDistance = 72;

/** Read the actual desktop bounds, including the space taken by the pinned sidebar. */
function paneSizing(pane: HTMLElement) {
  const min = parseFloat(getComputedStyle(pane).minWidth);
  const max = pane.parentElement!.getBoundingClientRect().width;
  return { min, max, width: pane.getBoundingClientRect().width };
}

type PaneLayout = {
  /** Fullscreen covers navigation and the main view without remounting the tabs. */
  maximized: boolean;
  /** Change layout without navigating away from either mounted document. */
  onMaximize: (full: boolean) => void;
};

/** Preview drags in CSS and keep the previously committed split available for restoration. */
function SupportDivider({ maximized, onMaximize }: PaneLayout) {
  const { t: tr } = useTranslation();
  const divider = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const handle = divider.current!;
    const pane = handle.parentElement!;
    /** Report the rendered width, including constraints applied after a sidebar or window resize. */
    function measure() {
      if (!handle.offsetWidth) return;
      const { min, max, width } = paneSizing(pane);
      handle.setAttribute("aria-valuemin", String(min));
      handle.setAttribute("aria-valuemax", String(Math.round(max)));
      handle.setAttribute("aria-valuenow", String(Math.round(width)));
    }
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    observer.observe(pane.parentElement!);
    return () => observer.disconnect();
  }, []);

  /** Save only split widths. Fullscreen uses the workspace width independently of this ratio. */
  function resize(
    pane: HTMLElement,
    width: number,
    min: number,
    max: number,
    full: boolean,
  ) {
    if (!full) {
      pane.style.setProperty(
        "--support-width",
        (Math.max(min, width) / max) * 100 + "%",
      );
    }
    onMaximize(full);
  }

  return (
    <Separator
      ref={divider}
      className="support-divider"
      decorative={false}
      orientation="vertical"
      tabIndex={0}
      aria-label={tr("Support pane")}
      aria-controls="support-pane"
      title={tr("Drag to resize the support pane. Double-click to reset.")}
      onDoubleClick={(event) => {
        event.currentTarget.parentElement!.style.removeProperty(
          "--support-width",
        );
        onMaximize(false);
      }}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        const handle = event.currentTarget;
        const pane = handle.parentElement!;
        handle.focus({ preventScroll: true });
        const previous = pane.style.getPropertyValue("--support-width");
        const { min, max, width } = paneSizing(pane);
        const initialWidth = maximized ? max : width;
        let snapped = maximized;
        /** Keep tracking the original pointer even while the visual divider is docked. */
        function move(delta: number) {
          const next = initialWidth - delta;
          snapped = max - next <= (snapped ? releaseDistance : snapDistance);
          resize(pane, next, min, max, snapped);
        }
        // dragWidth restores the pre-drag ratio before committing the final
        // position, so a snap never saves the last few pixels of the primary pane.
        dragWidth(handle, event, move, move, () => {
          pane.style.setProperty("--support-width", previous);
          onMaximize(maximized);
        });
      }}
      onKeyDown={(event) => {
        const pane = event.currentTarget.parentElement!;
        const { min, max, width } = paneSizing(pane);
        if (
          event.key === "Enter" ||
          (maximized && event.key === "ArrowRight")
        ) {
          event.preventDefault();
          onMaximize(!maximized);
          return;
        }
        const step = event.shiftKey ? 50 : 10;
        const targets: Record<string, number> = {
          ArrowLeft: width + step,
          ArrowRight: width - step,
          Home: min,
          End: max,
        };
        if (!Object.hasOwn(targets, event.key)) return;
        event.preventDefault();
        const next = targets[event.key];
        resize(pane, next, min, max, max - next <= snapDistance);
      }}
    />
  );
}

/** Only pane layout changes in fullscreen. Keep every tab and its draft mounted. */
export default function SupportPane({
  tabs: projectTabs,
  active,
  visible: supportVisible,
  maximized,
  onMaximize,
  onSelect: selectSupport,
  onClose: closeTab,
  renderTab,
  titleFor,
  onNew,
}: PaneLayout & {
  tabs: Tab[];
  active?: string;
  visible: boolean;
  onSelect?: (id: string) => void;
  onClose: (id: string) => void;
  renderTab: (tab: Tab) => ReactNode;
  titleFor: (tab: Tab) => string;
  onNew?: () => void;
}) {
  const { t: tr } = useTranslation();

  const [split, setSplit] = useState(false);
  useEffect(() => {
    if (!maximized) return;
    /** Let an open dialog or menu consume Escape before leaving fullscreen. */
    function exit(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector('[role="dialog"],[role="menu"]')
      )
        onMaximize(false);
    }
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [maximized, onMaximize]);
  const selectedTab = useRef<HTMLDivElement>(null);
  // The strip also shrinks when the workspace switches from split to
  // single-pane layout. Keep the active tab visible without scrolling the page.
  useEffect(() => {
    const tab = selectedTab.current;
    if (!supportVisible || !tab?.parentElement) return;
    const observer = new ResizeObserver(() =>
      tab.scrollIntoView({ block: "nearest", inline: "nearest" }),
    );
    observer.observe(tab.parentElement);
    return () => observer.disconnect();
  }, [supportVisible, active, projectTabs.length]);
  useEffect(() => {
    if (projectTabs.length < 2) setSplit(false);
  }, [projectTabs.length]);
  const second = split
    ? projectTabs.findLast((t) => t.id !== active)
    : undefined;

  return (
    <Tabs
      value={active ?? ""}
      onValueChange={selectSupport}
      id="support-pane"
      className="support-pane"
      hidden={!supportVisible}
      aria-label={tr("Support pane")}
    >
      {supportVisible && (
        <SupportDivider maximized={maximized} onMaximize={onMaximize} />
      )}
      <header className="support-header">
        <TabsList className="tabs" aria-label={tr("Support pane tabs")}>
          {projectTabs.map((tab) => {
            const Icon = tabIcons[tab.kind];
            const title = titleFor(tab);
            return (
              <div
                className={`tab ${active === tab.id ? "selected" : ""}`}
                key={tab.id}
                ref={active === tab.id ? selectedTab : undefined}
              >
                <Tooltip delayDuration={400}>
                  <TabsTrigger value={tab.id} asChild>
                    <TooltipTrigger>
                      <Icon size={14} aria-hidden="true" />
                      <span>{title}</span>
                    </TooltipTrigger>
                  </TabsTrigger>
                  <TooltipContent
                    side="bottom"
                    sideOffset={6}
                    collisionPadding={8}
                    className="max-w-[min(24rem,calc(100vw-1rem))] wrap-anywhere"
                  >
                    {title}
                  </TooltipContent>
                </Tooltip>
                <Button
                  variant="ghost"
                  aria-label={tr("Close {{title}}", { title })}
                  onClick={() => closeTab(tab.id)}
                >
                  <IconX size={12} />
                </Button>
              </div>
            );
          })}
        </TabsList>
        {onNew && (
          <IconButton label={tr("New tab")} onClick={onNew} side="bottom">
            <IconPlus />
          </IconButton>
        )}
        {projectTabs.length > 1 && (
          <IconButton
            label={split ? tr("Unstack tabs") : tr("Stack two tabs")}
            aria-pressed={split}
            onClick={() => setSplit(!split)}
            side="bottom"
          >
            <IconLayoutRows />
          </IconButton>
        )}
        <IconButton
          label={maximized ? tr("Exit full screen") : tr("Full screen")}
          onClick={() => onMaximize(!maximized)}
          side="bottom"
        >
          {maximized ? <IconArrowsMinimize /> : <IconArrowsMaximize />}
        </IconButton>
      </header>
      <div className={`support-content ${second ? "split" : ""}`}>
        {projectTabs.map((tab) => (
          <TabsContent
            forceMount
            value={tab.id}
            className="tab-content"
            key={tab.id}
            hidden={tab.id !== active && tab.id !== second?.id}
            style={{ order: tab.id === second?.id ? 0 : 1 }}
          >
            {renderTab(tab)}
          </TabsContent>
        ))}
      </div>
    </Tabs>
  );
}
