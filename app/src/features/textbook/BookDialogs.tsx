"use client";
/** Project preferences and explicit reader decisions over immutable book versions. */
import { useTranslation } from "react-i18next";
import { IconChevronDown, IconVersions } from "@tabler/icons-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useRef, useState } from "react";
import {
  SettingsActions,
  SettingRow,
  SettingChoices,
} from "../settings/SettingsLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { savedAt } from "@/components/RevisionStamp";
import ModelPicker, {
  type ModelPickerProps,
} from "@/features/chat/ModelPicker";

import { TextbookReviewChoice, TextbookTiming } from "./TextbookReviewChoice";
import { type BookView, type Preferences } from "./book";

type Actions = {
  /** Do not dismiss the decision while its write is in flight. */
  busy: boolean;
  /** Retain a rejected change for inspection. */
  error: string;
  /** Dismiss without applying changes. */
  close: () => void;
};

/** Configure the editor without changing the current chat composer. */
export function BookSettings({
  model,
  settings,
  save,
  busy,
  error,
  updated,
  onEdit,
}: Omit<Actions, "close"> & {
  updated: boolean;
  onEdit: () => void;
  model: ModelPickerProps;
  settings: Preferences;
  save: (settings: Preferences) => void;
}) {
  const { t: tr } = useTranslation();

  const [idle, setIdle] = useState<number | null>(
    settings.textbookIdleMinutes ?? null,
  );
  const [reviewTextbook, setReviewTextbook] = useState(
    settings.reviewTextbook ?? false,
  );
  const [dedicated, setDedicated] = useState(!!settings.authorConnection);
  const [choice, setChoice] = useState({
    connectionId: settings.authorConnection ?? model.connectionId,
    modelId: settings.authorModel ?? model.value,
  });
  const [depth, setDepth] = useState(String(settings.outlineDepth));
  const missing =
    dedicated &&
    (!choice.modelId ||
      !model.groups.some((g) => g.connection.id === choice.connectionId));
  return (
    <form
      onChange={onEdit}
      className="min-w-0 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing || busy) return;
        save({
          reviewTextbook,
          textbookIdleMinutes: idle,
          outlineDepth: Number(depth),
          authorConnection: dedicated ? choice.connectionId : null,
          authorModel: dedicated ? choice.modelId : null,
        });
      }}
    >
      <TextbookReviewChoice
        review={reviewTextbook}
        disabled={busy}
        onChange={setReviewTextbook}
      />
      <TextbookTiming
        inherit
        minutes={idle}
        disabled={busy}
        onChange={setIdle}
      />
      <SettingRow
        label={
          <label htmlFor="outline-depth">{tr("Maximum outline depth")}</label>
        }
        hint={tr("Chapters count as level 1.")}
      >
        <Input
          id="outline-depth"
          className="w-24"
          type="number"
          min={1}
          step={1}
          required
          value={depth}
          onChange={(e) => setDepth(e.target.value)}
        />
      </SettingRow>
      <SettingRow label={tr("Editing model")}>
        <SettingChoices
          name="editor"
          label={tr("Editing model")}
          disabled={busy}
          options={[
            ["chat", tr("Use each chat’s model")],
            ["dedicated", tr("Use a separate model")],
          ]}
          value={dedicated ? "dedicated" : "chat"}
          onChange={(v) => setDedicated(v === "dedicated")}
        />
        {dedicated && (
          <div className="min-w-0">
            <ModelPicker
              {...model}
              value={choice.modelId}
              connectionId={choice.connectionId}
              onSelect={(choice) => {
                onEdit();
                setChoice(choice);
              }}
            />
            {missing && (
              <p className="mt-2 text-muted-foreground">
                {tr("Select an available connection and model.")}
              </p>
            )}
          </div>
        )}
      </SettingRow>
      <SettingsActions
        busy={busy}
        disabled={missing}
        saved={updated}
        error={error}
      />
    </form>
  );
}

/** Keep edition selection in the metadata line on both the overview and comparison. */
export function EditionPicker({
  history,
  selected,
  onSelect,
  onCompare,
  label,
  latest = history[0]?.version,
}: {
  /** Published editions available on this side, newest first. */
  history: BookView["history"];
  /** Edition displayed in the trigger. */
  selected: BookView["history"][number];
  /** Read the chosen saved edition without modifying it. */
  onSelect: (version: number) => void;
  /** Only the overview opens a comparison. Restore focus to its persistent trigger on return. */
  onCompare?: (trigger: HTMLButtonElement | null) => void;
  /** Identify the side when two edition selectors share a toolbar. */
  label?: string;
  /** Filtered comparison menus can omit the newest edition. */
  latest?: number;
}) {
  const { t: tr } = useTranslation();
  const trigger = useRef<HTMLButtonElement>(null);
  // A single available edition is a label, including on either side of a comparison.
  if (history.length === 1)
    return <span className="tabular-nums">{selected.edition}</span>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="sm"
          aria-label={
            label
              ? label + " " + selected.edition
              : tr("Switch edition, reading {{edition}}", {
                  edition: selected.edition,
                })
          }
        >
          {onCompare && <IconVersions data-icon="inline-start" />}
          {selected.edition}
          <IconChevronDown data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {onCompare && (
          <>
            <DropdownMenuItem onSelect={() => onCompare(trigger.current)}>
              <IconVersions />
              {tr("Compare editions")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuRadioGroup
          value={String(selected.version)}
          onValueChange={(value) => {
            if (Number(value) !== selected.version) onSelect(Number(value));
          }}
        >
          {history.map((entry) => (
            <DropdownMenuRadioItem
              key={entry.version}
              value={String(entry.version)}
            >
              <span className="tabular-nums">{entry.edition}</span>
              <span className="ml-auto text-xs text-muted-foreground">
                {entry.version === latest
                  ? tr("Current edition")
                  : savedAt(entry.createdAt)}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
