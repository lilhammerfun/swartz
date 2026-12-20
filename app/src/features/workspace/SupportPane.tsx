"use client";
/** Layout for project notes, textbooks and subthreads beside the primary workspace. */
import { useTranslation } from "react-i18next";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  IconBook2,
  IconMessageCircle,
  IconBrandWikipedia,
  IconLayoutRows,
  IconX,
} from "@tabler/icons-react";
import type { Tab } from "@/lib/types";

const tabIcons = {
  note: IconBrandWikipedia,
  thread: IconMessageCircle,
  textbook: IconBook2,
};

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
      {projectTabs.length > 0 && (
        <div className="support-header">
          <TabsList className="tabs" aria-label={tr("Support pane tabs")}>
            {projectTabs.map((tab) => {
              const Icon = tabIcons[tab.kind];
              return (
                <div
                  className={`tab ${active === tab.id ? "selected" : ""}`}
                  key={tab.id}
                  ref={active === tab.id ? selectedTab : undefined}
                >
                  <TabsTrigger value={tab.id}>
                    <Icon size={14} aria-hidden="true" />
                    <span>{titleFor(tab)} </span>
                  </TabsTrigger>
                  <Button
                    variant="ghost"
                    aria-label={tr("Close {{title}}", { title: titleFor(tab) })}
                    onClick={() => closeTab(tab.id)}
                  >
                    <IconX size={12} />
                  </Button>
                </div>
              );
            })}
          </TabsList>
          {projectTabs.length > 1 && (
            <IconButton
              label={tr("Stack two tabs")}
              variant={split ? "default" : "ghost"}
              aria-pressed={split}
              onClick={() => setSplit(!split)}
            >
              <IconLayoutRows />
            </IconButton>
          )}
        </div>
      )}
      <div className={`support-content ${second ? "split" : ""}`}>
        {!projectTabs.length && supportVisible && children && (
          <div className="tab-content support-home">{children}</div>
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
            {renderTab(tab)}
          </TabsContent>
        ))}
      </div>
    </Tabs>
  );
}
