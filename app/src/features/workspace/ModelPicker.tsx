"use client";
/** Official Model Selector menu composition with account connections and searchable custom model IDs. */
import { useRef, useState } from "react";
import {
  IconCheck,
  IconChevronDown,
  IconSearch,
  IconSettings,
} from "@tabler/icons-react";
import { InputGroupButton } from "@/components/ui/input-group";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert } from "@/components/ui/alert";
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
import type { Connection } from "@/lib/types";

/** Account-owned connection choice and its loaded catalog, without any credential fields. */
export type ModelPickerProps = {
  /** Saved connections belonging to the signed-in account. */
  connections: Connection[];
  /** Selected connection; an empty value means no connection is configured. */
  connectionId: string;
  /** Models loaded for the selected connection, without synthetic demo entries. */
  models: { id: string; label: string }[];
  /** Selected provider-native model ID, including an explicit custom choice. */
  value: string;
  /** Whether the selected connection's catalog is being loaded. */
  loading: boolean;
  /** User-visible catalog failure, or an empty string on success. */
  error: string;
  /** Prevent changes while the caller is accepting or recovering a request. */
  disabled?: boolean;
  /** Select a connection and let the owner refresh its catalog. */
  onConnectionChange: (value: string) => void;
  /** Store a model choice without sending a message. */
  onValueChange: (value: string) => void;
  /** Reload the selected connection's catalog after a failed request. */
  onReload: () => void;
  /** Open account model settings after menu focus has been restored. */
  onConfigure: () => void;
};

/** Use the official radio menu for selection; Command handles catalog search and explicit custom IDs. */
export default function ModelPicker({
  connections,
  connectionId,
  models,
  value,
  loading,
  error,
  disabled,
  onConnectionChange,
  onValueChange,
  onReload,
  onConfigure,
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const afterClose = useRef<"search" | "settings" | null>(null);
  const [query, setQuery] = useState("");
  const custom = query.trim();
  const selectedModel = models.find((model) => model.id === value);
  const selectedConnection = connections.find(
    (item) => item.id === connectionId,
  );
  /** Preserve provider IDs while committing selection and closing either picker surface. */
  function choose(id: string) {
    onValueChange(id);
    setOpen(false);
    setSearchOpen(false);
  }
  /** Move focus out of the closing menu before opening another modal surface. */
  function finishMenuClose(event: Event) {
    const next = afterClose.current;
    if (!next) return;
    event.preventDefault();
    afterClose.current = null;
    trigger.current?.focus();
    if (next === "settings") onConfigure();
    else {
      setQuery("");
      setSearchOpen(true);
    }
  }
  const feedback = loading ? (
    <div role="status" aria-label="Loading models" className="space-y-2 p-3">
      <Skeleton className="h-7 w-full" />
      <Skeleton className="h-7 w-2/3" />
    </div>
  ) : error ? (
    <Alert variant="destructive" className="m-2 w-auto">
      Unable to load models: {error}
      <Button variant="outline" onClick={onReload}>
        Reload
      </Button>
    </Alert>
  ) : null;
  return (
    <>
      <div className="model-picker">
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger asChild>
            <InputGroupButton
              variant="outline"
              size="sm"
              ref={trigger}
              aria-label={`Model: ${selectedModel?.label || value || "Choose model"}`}
              className="model-combobox"
              disabled={disabled}
            >
              <span>{selectedModel?.label || value || "Choose model"}</span>
              <IconChevronDown />
            </InputGroupButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            side="top"
            className="w-72 max-w-[calc(100vw-2rem)]"
            onCloseAutoFocus={finishMenuClose}
          >
            {connections.length > 1 && (
              <>
                <DropdownMenuLabel>Connection</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={connectionId}
                  onValueChange={onConnectionChange}
                >
                  {connections.map((item) => (
                    <DropdownMenuRadioItem key={item.id} value={item.id}>
                      {item.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
              </>
            )}
            {connectionId && (
              <>
                <DropdownMenuItem
                  onSelect={() => {
                    afterClose.current = "search";
                  }}
                >
                  <IconSearch />
                  Search or enter model ID
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {feedback || (
                  <DropdownMenuRadioGroup value={value} onValueChange={choose}>
                    {value && !selectedModel && (
                      <DropdownMenuRadioItem value={value}>
                        <span className="truncate">{value}</span>
                      </DropdownMenuRadioItem>
                    )}
                    {models.map((model) => (
                      <DropdownMenuRadioItem key={model.id} value={model.id}>
                        <span className="truncate">
                          {model.label || model.id}
                        </span>
                      </DropdownMenuRadioItem>
                    ))}
                    {!models.length && !value && (
                      <DropdownMenuItem disabled>
                        No models listed
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuRadioGroup>
                )}
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem
              onSelect={() => {
                afterClose.current = "settings";
              }}
            >
              <IconSettings />
              Manage models
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
        <DialogContent
          className="overflow-hidden p-0"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <DialogHeader className="sr-only">
            <DialogTitle>Choose model</DialogTitle>
            <DialogDescription>
              Search models for {selectedConnection?.label || "your connection"}
              , or enter a provider model ID.
            </DialogDescription>
          </DialogHeader>
          <Command>
            <CommandInput
              aria-label="Search or enter a model ID"
              placeholder="Search or enter a model ID"
              className="pr-10"
              value={query}
              onValueChange={setQuery}
            />
            <CommandList>
              {feedback || (
                <>
                  <CommandEmpty>No matching models</CommandEmpty>
                  <CommandGroup heading="Available models">
                    {models.map((model) => (
                      <CommandItem
                        key={model.id}
                        value={model.id}
                        keywords={[model.label]}
                        disabled={disabled}
                        onSelect={() => choose(model.id)}
                      >
                        <span className="flex-1 truncate">
                          {model.label || model.id}
                        </span>
                        {value === model.id && <IconCheck size={16} />}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </>
              )}
              {custom && !models.some((model) => model.id === custom) && (
                <CommandGroup heading="Custom model">
                  <CommandItem
                    value={custom}
                    disabled={disabled}
                    onSelect={() => choose(custom)}
                  >
                    Use {custom}
                  </CommandItem>
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  );
}
