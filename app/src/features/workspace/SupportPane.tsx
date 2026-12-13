"use client";
/** Layout for project-scoped notes and subthreads beside the primary conversation. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button, ButtonGroup } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  IconMessageCircle,
  IconGitBranch,
  IconBrandWikipedia,
  IconLayoutRows,
  IconX,
  IconChevronRight,
} from "@tabler/icons-react";
import type { Tab } from "@/lib/types";

/** Keep open editors mounted while switching between tabs or the related thread list. */
export default function SupportPane({
  tabs: projectTabs,
  hasRelated,
  active,
  visible: supportVisible,
  onSelect: selectSupport,
  onClose: closeTab,
  onCollapse,
  renderTab,
  titleFor,
  children,
}: {
  tabs: Tab[];
  hasRelated: boolean;
  active: string;
  visible: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onCollapse: () => void;
  renderTab: (tab: Tab) => ReactNode;
  titleFor: (tab: Tab) => string;
  children: ReactNode;
}) {
  const [split, setSplit] = useState(false);
  const selectedTab = useRef<HTMLDivElement>(null);
  const activeTab = projectTabs.find((t) => t.id === active);
  const showingHome = !activeTab;
  // A new tab should reveal its title even when earlier tabs fill the strip.
  useEffect(() => {
    if (supportVisible)
      selectedTab.current?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
  }, [supportVisible, activeTab?.id, projectTabs.length]);
  useEffect(() => {
    if (projectTabs.length < 2) setSplit(false);
  }, [projectTabs.length]);
  const second =
    split && !showingHome
      ? projectTabs.filter((t) => t.id !== activeTab?.id).at(-1)
      : undefined;

  return (
    <Tabs
      value={activeTab?.id ?? "home"}
      onValueChange={selectSupport}
      className="support-pane"
      hidden={!supportVisible}
      aria-label="Notes and subthreads"
    >
      <div className="support-header">
        {projectTabs.length > 0 && (
          <TabsList className="tabs" aria-label="Support pane tabs">
            {projectTabs.map((tab) => (
              <div
                className={`tab ${activeTab?.id === tab.id ? "selected" : ""}`}
                key={tab.id}
                ref={activeTab?.id === tab.id ? selectedTab : undefined}
              >
                <TabsTrigger value={tab.id}>
                  {tab.kind === "note" ? (
                    <IconBrandWikipedia size={14} />
                  ) : (
                    <IconMessageCircle size={14} />
                  )}
                  <span>{titleFor(tab)} </span>
                </TabsTrigger>
                <Button
                  variant="ghost"
                  aria-label={`Close ${titleFor(tab)}`}
                  onClick={() => closeTab(tab.id)}
                >
                  <IconX size={12} />
                </Button>
              </div>
            ))}
          </TabsList>
        )}
        <ButtonGroup aria-label="Support pane layout">
          {hasRelated && !showingHome && (
            <IconButton
              label="Related subthreads"
              variant="default"
              onClick={() => selectSupport("home")}
            >
              <IconGitBranch />
            </IconButton>
          )}
          {projectTabs.length > 1 && !showingHome && (
            <IconButton
              label="Stack two tabs"
              variant="default"
              className="aria-pressed:bg-[var(--action-pressed)]"
              aria-pressed={split}
              onClick={() => setSplit(!split)}
            >
              <IconLayoutRows />
            </IconButton>
          )}
          <IconButton
            variant="default"
            label="Collapse support pane"
            onClick={onCollapse}
          >
            <IconChevronRight />
          </IconButton>
        </ButtonGroup>
      </div>
      <div className={`support-content ${second ? "split" : ""}`}>
        <div className="tab-content support-home" hidden={!showingHome}>
          {showingHome && supportVisible && children}
        </div>
        {projectTabs.map((tab) => (
          <TabsContent
            forceMount
            value={tab.id}
            className="tab-content"
            key={tab.id}
            hidden={tab.id !== activeTab?.id && tab.id !== second?.id}
            style={{ order: tab.id === second?.id ? 0 : 1 }}
          >
            {renderTab(tab)}
          </TabsContent>
        ))}
      </div>
    </Tabs>
  );
}
