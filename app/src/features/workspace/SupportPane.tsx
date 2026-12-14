"use client";
/** Layout for project-scoped notes and subthreads beside the primary conversation. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/controls";
import {
  IconMessageCircle,
  IconHome,
  IconBrandWikipedia,
  IconLayoutRows,
  IconX,
} from "@tabler/icons-react";
import type { Tab } from "@/lib/types";

/** Chat has a home alongside its tabs. The notes library already has its own landing page.
 * Keep open editors mounted when returning home or stacking two documents. */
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
  active: string;
  visible: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  renderTab: (tab: Tab) => ReactNode;
  titleFor: (tab: Tab) => string;
  children: ReactNode;
}) {
  const [split, setSplit] = useState(false);
  const selectedTab = useRef<HTMLDivElement>(null);
  const activeTab = projectTabs.find((t) => t.id === active);
  const showingHome = !activeTab;
  const hasHome = !!children;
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
      id="support-pane"
      className="support-pane"
      hidden={!supportVisible}
      aria-label="Notes and subthreads"
    >
      {projectTabs.length > 0 && (
        <div className="support-header">
          <TabsList className="tabs" aria-label="Support pane tabs">
            {hasHome && (
              <TabsTrigger
                value="home"
                className="support-home-tab"
                aria-label="Notes and subthreads home"
                title="Notes and subthreads home"
              >
                <IconHome aria-hidden="true" />
              </TabsTrigger>
            )}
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
          {!showingHome && projectTabs.length > 1 && (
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
        </div>
      )}
      <div className={`support-content ${second ? "split" : ""}`}>
        {hasHome &&
          showingHome &&
          supportVisible &&
          (projectTabs.length ? (
            <TabsContent value="home" className="tab-content support-home">
              {children}
            </TabsContent>
          ) : (
            <div className="tab-content support-home">{children}</div>
          ))}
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
