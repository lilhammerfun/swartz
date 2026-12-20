"use client";
/** Layout for project notes, textbooks and subthreads beside the primary workspace. */
import { useTranslation } from "react-i18next";
import {
  createContext,
  useContext,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Separator } from "@/components/ui/separator";
import { dragWidth } from "@/lib/drag-width";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  IconBook2,
  IconMessageCircle,
  IconBrandWikipedia,
  IconLayoutRows,
  IconDots,
  IconX,
} from "@tabler/icons-react";
import type { Tab } from "@/lib/types";

/** Only the active tab can contribute commands to the shared header. */
const HeaderTarget = createContext<{
  /** Mount the trigger outside the scrolling tab strip. */
  target: HTMLDivElement;
  /** Whether two tabs are currently visible. */
  split: boolean;
  /** Absent when a second tab is unavailable. */
  toggleSplit?: () => void;
} | null>(null);

/** The pane owns layout commands. The active reader or editor supplies its own menu items. */
export function SupportTabActions({ children }: { children: ReactNode }) {
  const { t: tr } = useTranslation();
  const header = useContext(HeaderTarget);
  if (!header) return null;
  return createPortal(
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="icon-button"
          aria-label={tr("More actions")}
          title={tr("More actions")}
        >
          <IconDots />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {header.toggleSplit && (
          <>
            <DropdownMenuItem onSelect={header.toggleSplit}>
              <IconLayoutRows />
              {header.split ? tr("Unstack tabs") : tr("Stack two tabs")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {children}
      </DropdownMenuContent>
    </DropdownMenu>,
    header.target,
  );
}

const tabIcons = {
  note: IconBrandWikipedia,
  thread: IconMessageCircle,
  textbook: IconBook2,
};

/** Both panes reserve the same minimum. Read the active breakpoint from the layout. */
function paneSizing(pane: HTMLElement) {
  const style = getComputedStyle(pane);
  const min = parseFloat(style.minWidth);
  const max = Math.min(
    parseFloat(style.maxWidth),
    pane.parentElement!.clientWidth - min,
  );
  /** Keep keyboard and pointer adjustments within the same pixel range. */
  function setWidth(width: number) {
    pane.style.setProperty(
      "--support-width",
      Math.max(min, Math.min(max, width)) + "px",
    );
  }
  return { min, max, setWidth };
}

/** Resize only the outer split. The mounted pane retains the chosen width while hidden,
 * and CSS can still switch to full width on narrow screens without losing it. */
function SupportDivider() {
  const { t: tr } = useTranslation();
  const divider = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const handle = divider.current!;
    const pane = handle.parentElement!;
    /** Report the rendered width, including constraints applied after a sidebar or window resize. */
    function measure() {
      if (!handle.offsetWidth) return;
      const { min, max } = paneSizing(pane);
      handle.setAttribute("aria-valuemin", String(min));
      handle.setAttribute("aria-valuemax", String(max));
      handle.setAttribute("aria-valuenow", String(pane.offsetWidth));
    }
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    observer.observe(pane.parentElement!);
    return () => observer.disconnect();
  }, []);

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
      onDoubleClick={(event) =>
        event.currentTarget.parentElement!.style.removeProperty(
          "--support-width",
        )
      }
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        const handle = event.currentTarget;
        const pane = handle.parentElement!;
        handle.focus({ preventScroll: true });
        const previous = pane.style.getPropertyValue("--support-width");
        const start = pane.getBoundingClientRect().width;
        const { setWidth } = paneSizing(pane);
        /** Moving the left edge right shrinks the pane. Preview without rendering the editors. */
        function resize(delta: number) {
          setWidth(start - delta);
        }
        dragWidth(handle, event, resize, resize, () =>
          pane.style.setProperty("--support-width", previous),
        );
      }}
      onKeyDown={(event) => {
        const pane = event.currentTarget.parentElement!;
        const { min, max, setWidth } = paneSizing(pane);
        const step = event.shiftKey ? 50 : 10;
        const width = pane.getBoundingClientRect().width;
        const targets: Record<string, number> = {
          ArrowLeft: width + step,
          ArrowRight: width - step,
          Home: min,
          End: max,
        };
        if (!Object.hasOwn(targets, event.key)) return;
        event.preventDefault();
        setWidth(targets[event.key]);
      }}
    />
  );
}

/** Show the support home only when no tabs remain. Keep inactive editors mounted. */
export default function SupportPane({
  tabs: projectTabs,
  active,
  visible: supportVisible,
  onSelect: selectSupport,
  onClose: closeTab,
  renderTab,
  titleFor,
  children,
}: {
  tabs: Tab[];
  active?: string;
  visible: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  renderTab: (tab: Tab) => ReactNode;
  titleFor: (tab: Tab) => string;
  children: ReactNode;
}) {
  const { t: tr } = useTranslation();

  const [split, setSplit] = useState(false);
  const [headerTarget, setHeaderTarget] = useState<HTMLDivElement | null>(null);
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
      {supportVisible && <SupportDivider />}
      {projectTabs.length > 0 && (
        <div className="support-header">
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
          <div
            className="flex shrink-0 items-center empty:hidden"
            ref={setHeaderTarget}
          />
        </div>
      )}
      <div className={`support-content ${second ? "split" : ""}`}>
        {supportVisible && children && (
          <div
            className="tab-content flex flex-col"
            hidden={!!projectTabs.length}
          >
            {children}
          </div>
        )}
        {projectTabs.map((tab) => (
          <TabsContent
            forceMount
            value={tab.id}
            className="tab-content"
            key={tab.id}
            hidden={tab.id !== active && tab.id !== second?.id}
            style={{ order: tab.id === second?.id ? 0 : 1 }}
          >
            <HeaderTarget.Provider
              value={
                supportVisible && tab.id === active && headerTarget
                  ? {
                      target: headerTarget,
                      split,
                      toggleSplit:
                        projectTabs.length > 1
                          ? () => setSplit((value) => !value)
                          : undefined,
                    }
                  : null
              }
            >
              {renderTab(tab)}
            </HeaderTarget.Provider>
          </TabsContent>
        ))}
      </div>
    </Tabs>
  );
}
