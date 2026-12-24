"use client";
/** Select the model and its billing connection together in the menu or searchable catalog. */
import { useTranslation } from "react-i18next";
import { useRef, useState } from "react";
import { defaultFilter } from "cmdk";
import Link from "next/link";
import { settingsHref } from "@/features/workspace/navigation";
import {
  IconCheck,
  IconChevronDown,
  IconSearch,
  IconSettings,
} from "@tabler/icons-react";
import { InputGroupButton } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import ModelLogo from "./ModelLogo";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Command,
  CommandInput,
  CommandList,
  CommandGroup,
  CommandItem,
  CommandEmpty,
} from "@/components/ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  connectionName,
  pickerGroups,
  type ModelChoice,
  type ModelGroup,
} from "./model-options";

/** Account catalogs are shared. The route and selection handler belong to one composer. */
export type ModelPickerProps = {
  /** All configured connections, including any still loading or needing a retry. */
  groups: ModelGroup[];
  /** Do not show an empty provider list before the account's connections resolve. */
  connectionsLoading: boolean;
  /** Account-level errors are separate from individual catalog failures. */
  connectionsError?: string;
  /** Reload saved connections without remounting the composer. */
  onRetryConnections: () => void;
  /** Selected saved connection, empty when the user must choose one. */
  connectionId: string;
  /** Native model ID on that connection, including explicit custom IDs. */
  value: string;
  /** Disallow changes during request admission or recovery. */
  disabled?: boolean;
  /** Omit the navigation link when already inside connection settings. */
  inSettings?: boolean;
  /** Select both identifiers atomically without submitting a prompt. */
  onSelect: (choice: ModelChoice) => void;
  /** Refresh stale catalogs on open, or retry a specific connection by ID. */
  onReload: (id?: string) => void;
};

/** Group choices by provider and connection in both surfaces, including duplicate model IDs. */
export default function ModelPicker({
  groups,
  connectionsLoading,
  connectionsError,
  onRetryConnections,
  connectionId,
  value,
  disabled,
  inSettings,
  onSelect,
  onReload,
}: ModelPickerProps) {
  const { t: tr } = useTranslation();

  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchAfterClose = useRef(false);
  const [query, setQuery] = useState("");
  const custom = query.trim();
  const connections = groups.map((group) => group.connection);
  const visible = pickerGroups(groups);
  const selected = connections.find(
    (connection) => connection.id === connectionId,
  );
  const title =
    selected && value
      ? tr("{{model}} on {{connection}}", {
          model: value,
          connection: connectionName(selected, connections),
        })
      : tr("Choose model");

  /** Keep an explicit custom ID selectable even if the registry does not list it. */
  function options(group: ModelGroup) {
    if (
      group.connection.id === connectionId &&
      group.connection.visibleModelIds == null &&
      value &&
      !group.models.some((model) => model.id === value)
    )
      return [{ id: value, label: value }, ...group.models];
    return group.models;
  }
  /** The clicked group's connection always wins, even when another group offers the same ID. */
  function choose(id: string, modelId: string) {
    if (disabled) return;
    onSelect({ connectionId: id, modelId });
    setOpen(false);
    setSearchOpen(false);
  }
  /** Transfer focus after Radix dismisses the dropdown. */
  function finishMenuClose(event: Event) {
    if (!searchAfterClose.current) return;
    event.preventDefault();
    searchAfterClose.current = false;
    trigger.current?.focus();
    setQuery("");
    setSearchOpen(true);
  }
  return (
    <div className="model-picker">
      <DropdownMenu
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) onReload();
        }}
      >
        <DropdownMenuTrigger asChild>
          <InputGroupButton
            variant="outline"
            size="sm"
            ref={trigger}
            aria-label={
              connectionsLoading
                ? tr("Loading models…")
                : tr("Model: {{title}}", { title })
            }
            title={connectionsLoading ? undefined : title}
            className="model-combobox"
            disabled={disabled || connectionsLoading}
          >
            {value && !connectionsLoading && !connectionsError && (
              <ModelLogo providerId={selected?.providerId} modelId={value} />
            )}
            {connectionsLoading ? (
              <Skeleton className="h-3 w-20" />
            ) : (
              <span>
                {connectionsError
                  ? tr("Models unavailable")
                  : value || tr("Choose model")}
              </span>
            )}
            <IconChevronDown />
          </InputGroupButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          side="top"
          className="w-80 max-w-[calc(100vw-2rem)]"
          onCloseAutoFocus={finishMenuClose}
        >
          {connectionsError && (
            <>
              <DropdownMenuLabel className="whitespace-normal text-destructive">
                {connectionsError}
              </DropdownMenuLabel>
              <DropdownMenuItem onSelect={onRetryConnections}>
                {tr("Retry connections")}
              </DropdownMenuItem>
            </>
          )}
          {groups.length ? (
            <>
              <DropdownMenuItem
                onSelect={() => {
                  searchAfterClose.current = true;
                }}
              >
                <IconSearch />
                {tr("Search or enter model ID")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <div className="max-h-[min(45vh,22rem)] overflow-y-auto">
                {!visible.length && (
                  <DropdownMenuLabel className="text-muted-foreground">
                    {tr("No visible models")}
                  </DropdownMenuLabel>
                )}
                {visible.map((group) => {
                  const { connection, loading, error } = group;
                  const name = connectionName(connection, connections);
                  return (
                    <DropdownMenuRadioGroup
                      key={connection.id}
                      className="border-t first:border-t-0"
                      aria-label={name}
                      value={connection.id === connectionId ? value : ""}
                      onValueChange={(modelId) =>
                        choose(connection.id, modelId)
                      }
                    >
                      <DropdownMenuLabel
                        className="flex items-center gap-2 text-xs text-muted-foreground"
                        title={name}
                      >
                        <ModelLogo providerId={connection.providerId} />
                        <span className="truncate">{name}</span>
                      </DropdownMenuLabel>
                      {loading ? (
                        <Skeleton
                          className="mx-2 my-1 h-6 w-2/3"
                          role="status"
                          aria-label={tr("Loading models for {{name}}", {
                            name,
                          })}
                        />
                      ) : error ? (
                        <DropdownMenuItem
                          className="text-destructive"
                          title={error}
                          onSelect={(event) => {
                            event.preventDefault();
                            onReload(connection.id);
                          }}
                        >
                          {tr("Retry loading models")}
                        </DropdownMenuItem>
                      ) : (
                        !group.models.length && (
                          <DropdownMenuItem disabled>
                            {tr("No catalog models")}
                          </DropdownMenuItem>
                        )
                      )}
                      {options(group).map((model) => (
                        <DropdownMenuRadioItem
                          key={model.id}
                          className="pl-6"
                          value={model.id}
                          title={model.label}
                          showIndicator={false}
                        >
                          <ModelLogo
                            providerId={connection.providerId}
                            modelId={model.id}
                          />
                          <span className="flex-1 truncate">{model.id}</span>
                          {connection.id === connectionId &&
                            value === model.id && (
                              <IconCheck className="text-primary" />
                            )}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  );
                })}
              </div>
              {!inSettings && <DropdownMenuSeparator />}
            </>
          ) : (
            !connectionsError && (
              <DropdownMenuLabel className="text-muted-foreground">
                {tr("Connect a provider to choose a model.")}
              </DropdownMenuLabel>
            )
          )}
          {!inSettings && (
            <DropdownMenuItem asChild>
              <Link href={settingsHref("connections")} scroll={false}>
                <IconSettings />
                {tr("Manage connections")}
              </Link>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
        <DialogContent
          className="overflow-hidden p-0"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <DialogHeader className="sr-only">
            <DialogTitle>{tr("Choose model")}</DialogTitle>
            <DialogDescription>
              {tr(
                "Search all configured providers or use a custom model ID with a specific connection.",
              )}
            </DialogDescription>
          </DialogHeader>
          <Command
            // Opaque connection IDs disambiguate items but should never match a search.
            // Keep custom entries below catalog matches so Enter selects the match.
            filter={(value, search, keywords = []) =>
              value.startsWith("custom:")
                ? Number.EPSILON
                : defaultFilter(keywords[0] ?? "", search, keywords.slice(1))
            }
          >
            <CommandInput
              aria-label={tr("Search or enter a model ID")}
              placeholder={tr("Search providers, models or model IDs")}
              className="pr-10"
              value={query}
              onValueChange={setQuery}
            />
            <CommandList>
              <CommandEmpty>{tr("No matching models")}</CommandEmpty>
              {visible.map((group) => {
                const name = connectionName(group.connection, connections);
                const id = group.connection.id;
                return (
                  <CommandGroup
                    key={id}
                    value={id}
                    heading={
                      <span className="flex items-center gap-2">
                        <ModelLogo providerId={group.connection.providerId} />
                        <span className="truncate">{name}</span>
                      </span>
                    }
                  >
                    {options(group).map((model) => (
                      <CommandItem
                        key={model.id}
                        className="pl-6"
                        value={id + ":" + model.id}
                        keywords={[model.id, model.label, name]}
                        disabled={disabled}
                        onSelect={() => choose(id, model.id)}
                      >
                        <ModelLogo
                          providerId={group.connection.providerId}
                          modelId={model.id}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{model.id}</span>
                          {model.label && model.id !== model.label && (
                            <small className="block truncate">
                              {model.label}
                            </small>
                          )}
                        </span>
                        {id === connectionId && value === model.id && (
                          <IconCheck />
                        )}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                );
              })}
              {custom && (
                <CommandGroup heading={tr("Custom model ID")}>
                  {groups
                    .filter(
                      (group) =>
                        !options(group).some((model) => model.id === custom),
                    )
                    .map(({ connection }) => (
                      <CommandItem
                        key={connection.id}
                        value={"custom:" + connection.id + ":" + custom}
                        disabled={disabled}
                        onSelect={() => choose(connection.id, custom)}
                      >
                        <ModelLogo modelId={custom} />
                        <span className="truncate">
                          {tr("Use “{{model}}”", { model: custom })}
                        </span>
                        <span className="ml-auto flex max-w-1/2 items-center gap-1.5 text-muted-foreground">
                          <ModelLogo providerId={connection.providerId} />
                          <span className="truncate">
                            {connectionName(connection, connections)}
                          </span>
                        </span>
                      </CommandItem>
                    ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </div>
  );
}
