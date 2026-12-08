"use client";
/** AI Elements Model Selector placement with searchable catalog choices for the current account connection. */
import { useRef, useState } from "react";
import { IconCheck, IconChevronDown, IconSettings } from "@tabler/icons-react";
import { InputGroupButton } from "@/components/ui/input-group";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert } from "@/components/ui/alert";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Connection } from "@/lib/types";

/** Account-owned connection choice and its loaded catalog, without any credential fields. */
export type ModelPickerProps = {
  connections: Connection[];
  connectionId: string;
  models: { id: string; label: string }[];
  value: string;
  loading: boolean;
  error: string;
  disabled?: boolean;
  onConnectionChange: (value: string) => void;
  onValueChange: (value: string) => void;
  onReload: () => void;
  onConfigure: () => void;
};

/** Use radio selection for connections and a searchable combobox for potentially long model catalogs. */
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
  const trigger = useRef<HTMLButtonElement>(null);
  const configuring = useRef(false);
  const [query, setQuery] = useState("");
  const connection = connections.find((item) => item.id === connectionId);
  const custom = query.trim();
  /** Commit a real catalog ID or a supported explicit custom ID and restore focus to the trigger. */
  function choose(id: string) {
    onValueChange(id);
    setOpen(false);
  }
  return (
    <div className="model-picker">
      {connections.length > 1 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <InputGroupButton
              size="sm"
              disabled={disabled}
              aria-label="选择模型连接"
              className="connection-choice"
            >
              <span>{connection?.label ?? "选择连接"}</span>
              <IconChevronDown />
            </InputGroupButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top">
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
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setQuery("");
        }}
      >
        <PopoverTrigger asChild>
          <InputGroupButton
            size="sm"
            ref={trigger}
            role="combobox"
            aria-label="选择模型"
            aria-expanded={open}
            className="model-combobox"
            disabled={disabled}
          >
            <span>{value || "选择模型"}</span>
            <IconChevronDown />
          </InputGroupButton>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          side="top"
          className="w-80 max-w-[calc(100vw-2rem)] p-0"
          onCloseAutoFocus={(event) => {
            if (!configuring.current) return;
            // Mount settings after restoring the persistent trigger, so closing settings can return here.
            event.preventDefault();
            configuring.current = false;
            trigger.current?.focus();
            onConfigure();
          }}
        >
          {connectionId && (
            <Command>
              <CommandInput
                aria-label="搜索或输入模型 ID"
                placeholder="搜索或输入模型 ID"
                value={query}
                onValueChange={setQuery}
              />
              <CommandList>
                {loading ? (
                  <div
                    role="status"
                    aria-label="正在加载模型"
                    className="space-y-2 p-3"
                  >
                    <Skeleton className="h-7 w-full" />
                    <Skeleton className="h-7 w-2/3" />
                  </div>
                ) : error ? (
                  <Alert variant="destructive" className="m-2 w-auto">
                    模型目录读取失败：{error}
                    <Button variant="ghost" onClick={onReload}>
                      重新加载
                    </Button>
                  </Alert>
                ) : (
                  <>
                    <CommandEmpty>没有匹配的模型</CommandEmpty>
                    <CommandGroup heading="可用模型">
                      {models.map((model) => (
                        <CommandItem
                          key={model.id}
                          value={model.id}
                          keywords={[model.label]}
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
                  <CommandGroup heading="自定义模型">
                    <CommandItem value={custom} onSelect={() => choose(custom)}>
                      使用 {custom}
                    </CommandItem>
                  </CommandGroup>
                )}
              </CommandList>
            </Command>
          )}
          <div className={connectionId ? "border-t p-1" : "p-1"}>
            <Button
              variant="ghost"
              className="w-full justify-start"
              onClick={() => {
                configuring.current = true;
                setOpen(false);
              }}
            >
              <IconSettings />
              模型配置
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
