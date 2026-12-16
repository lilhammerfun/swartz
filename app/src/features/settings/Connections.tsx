"use client";

/** Manage each provider's saved connections inline. A key lives only in the active form. */
import { useTranslation } from "react-i18next";
import { useEffect, useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  IconChevronDown,
  IconPencil,
  IconPlus,
  IconSearch,
  IconTrash,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Alert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorText } from "@/lib/api";
import { IconButton, useConfirmation } from "@/components/ui/controls";
import ModelLogo from "@/features/chat/ModelLogo";
import { providerName, type ModelGroup } from "@/features/chat/model-options";
import type { Connection } from "@/lib/types";

/** Show connected providers first. The server decides which new connections are supported. */
export default function Connections({
  items,
  groups,
  onChanged,
  refreshError,
  refreshing,
}: {
  items: Connection[];
  groups: ModelGroup[];
  onChanged: () => void;
  refreshError: string;
  refreshing: boolean;
}) {
  const { t: tr } = useTranslation();

  const [providers, setProviders] = useState<string[]>();
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<{
    provider: string;
    item?: Connection;
  }>();
  const [saving, setSaving] = useState(false);
  const confirmation = useConfirmation();
  useEffect(() => {
    const request = new AbortController();
    setLoadError("");
    api<{ items: { id: string }[] }>("/model-providers", {
      signal: request.signal,
    })
      .then(({ items }) => {
        if (!request.signal.aborted) setProviders(items.map((p) => p.id));
      })
      .catch((error) => {
        if (!request.signal.aborted) setLoadError(errorText(error));
      });
    return () => request.abort();
  }, [attempt]);

  /** Removing a key leaves messages and notes intact, including past model choices. */
  function remove(item: Connection) {
    confirmation.confirm({
      title: tr("Remove “{{name}}”?", { name: item.label }),
      description: tr(
        "This key will no longer be available for new messages. Existing chats and notes will be kept.",
      ),
      label: tr("Remove connection"),
      action: async () => {
        await api("/model-connections/" + item.id, { method: "DELETE" });
        setEditor(undefined);
        onChanged();
      },
    });
  }
  const configured = Array.from(new Set(items.map((item) => item.providerId)));
  const available =
    refreshing || refreshError
      ? []
      : (providers?.filter((id) => !configured.includes(id)) ?? []);
  const matches = (id: string) =>
    (
      providerName(id) +
      " " +
      id +
      " " +
      items
        .filter((item) => item.providerId === id)
        .map((item) => [item.label, item.baseUrl].join(" "))
        .join(" ")
    )
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  const visible = [...configured.sort(), ...available].filter(matches);
  const busy = refreshing || saving;
  return (
    <>
      <p className="muted">
        {tr(
          "Connect a provider to use its models in chat. API keys are encrypted on the server. Each provider bills you directly.",
        )}
      </p>
      <label className="relative mb-4 block">
        <IconSearch
          aria-hidden="true"
          className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground"
        />
        <Input
          type="search"
          className="pl-8"
          aria-label={tr("Search providers")}
          placeholder={tr("Search providers")}
          value={query}
          disabled={saving}
          onChange={(e) => {
            setQuery(e.target.value);
            setEditor(undefined);
          }}
        />
      </label>
      {refreshError && (
        <Alert variant="destructive" className="error-bar">
          {tr("Unable to refresh connections.")} {refreshError}
          <Button variant="ghost" onClick={onChanged}>
            {tr("Reload")}
          </Button>
        </Alert>
      )}
      {loadError && (
        <Alert variant="destructive" className="error-bar">
          {tr("Unable to load providers.")} {loadError}
          <Button variant="ghost" onClick={() => setAttempt((n) => n + 1)}>
            {tr("Reload")}
          </Button>
        </Alert>
      )}
      {((!providers && !loadError) || (refreshing && !items.length)) && (
        <Skeleton
          className="h-14 w-full"
          role="status"
          aria-label={tr("Loading providers")}
        />
      )}
      {providers && !refreshing && !refreshError && !visible.length && (
        <p className="muted">
          {query ? tr("No matching providers.") : tr("No providers available.")}
        </p>
      )}
      <ul
        aria-label={tr("Model providers")}
        aria-busy={refreshing}
        className="divide-y border-y"
      >
        {visible.map((id) => {
          const name = providerName(id);
          const connections = items.filter((item) => item.providerId === id);
          const editing = editor?.provider === id;
          const adding = editing && !editor.item;
          return (
            <li key={id} className="py-3">
              <div className="flex min-h-8 items-center justify-between gap-3">
                <h2 className="flex items-center gap-2">
                  <ModelLogo providerId={id} className="size-5" />
                  {name}
                </h2>
                {providers?.includes(id) && !adding && (
                  <Button
                    size="sm"
                    variant={connections.length ? "ghost" : "outline"}
                    aria-label={
                      connections.length
                        ? tr("Add another {{name}} key", { name })
                        : tr("Configure {{name}}", { name })
                    }
                    disabled={busy}
                    onClick={() => setEditor({ provider: id })}
                  >
                    {connections.length ? (
                      <>
                        <IconPlus />
                        {tr("Add key")}
                      </>
                    ) : (
                      tr("Configure")
                    )}
                  </Button>
                )}
              </div>
              {connections.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center gap-1 py-1 pl-7 text-sm"
                >
                  <span className="min-w-0 basis-full sm:flex-1">
                    <span className="block truncate" title={item.label}>
                      {item.label}
                    </span>
                    {item.baseUrl && (
                      <span
                        className="block truncate text-xs text-muted-foreground"
                        title={item.baseUrl}
                      >
                        {item.baseUrl}
                      </span>
                    )}
                  </span>
                  <span className="mr-auto text-muted-foreground tabular-nums sm:mr-2">
                    ••••{item.keySuffix}
                  </span>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || editing}
                        aria-label={tr("Test {{name}}", { name: item.label })}
                      >
                        {tr("Test")}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="end" collisionPadding={12}>
                      <ConnectionTest
                        item={item}
                        models={
                          groups.find((g) => g.connection.id === item.id)
                            ?.models ?? []
                        }
                      />
                    </PopoverContent>
                  </Popover>
                  <IconButton
                    label={tr("Edit {{name}}", { name: item.label })}
                    disabled={busy}
                    onClick={() => setEditor({ provider: id, item })}
                  >
                    <IconPencil />
                  </IconButton>
                  <IconButton
                    label={tr("Remove {{name}}", { name: item.label })}
                    disabled={busy}
                    onClick={() => remove(item)}
                  >
                    <IconTrash />
                  </IconButton>
                </div>
              ))}
              {editing && (
                <ConnectionForm
                  key={editor.item?.id ?? id}
                  provider={id}
                  item={editor.item}
                  busy={saving}
                  setBusy={setSaving}
                  onClose={() => setEditor(undefined)}
                  onSaved={() => {
                    setEditor(undefined);
                    onChanged();
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
      {confirmation.dialog}
    </>
  );
}

/** A test runs only on submit. Gateways can use IDs outside the provider catalog. */
function ConnectionTest({
  item,
  models,
}: {
  item: Connection;
  models: ModelGroup["models"];
}) {
  const { t: tr } = useTranslation();

  const inputId = useId();
  const [model, setModel] = useState(models[0]?.id ?? "");
  const test = useMutation({
    mutationFn: () =>
      api<void>("/model-connections/" + item.id + "/test", {
        method: "POST",
        body: JSON.stringify({ modelId: model.trim() }),
      }),
    retry: false,
  });
  /** Both a catalog choice and a typed ID invalidate the previous test result. */
  function changeModel(id: string) {
    setModel(id);
    test.reset();
  }
  return (
    <form
      className="grid gap-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (model.trim() && !test.isPending) test.mutate();
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={inputId}>{tr("Model ID")}</Label>
        <div className="relative flex items-center">
          <ModelLogo
            providerId={item.providerId}
            modelId={model}
            className="absolute left-2.5"
          />
          <Input
            id={inputId}
            required
            className="px-9"
            value={model}
            disabled={test.isPending}
            onChange={(event) => changeModel(event.target.value)}
          />
          {models.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="absolute right-0"
                  aria-label={tr("Choose a test model")}
                  disabled={test.isPending}
                >
                  <IconChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="max-h-64 w-64 max-w-[calc(100vw-2rem)]"
              >
                <DropdownMenuRadioGroup
                  value={model}
                  onValueChange={changeModel}
                >
                  {models.map(({ id }) => (
                    <DropdownMenuRadioItem key={id} value={id} title={id}>
                      <ModelLogo providerId={item.providerId} modelId={id} />
                      <span className="truncate">{id}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      <p className="text-xs wrap-anywhere text-muted-foreground">
        {tr("Sends a short prompt to")}{" "}
        {item.baseUrl ? (
          new URL(item.baseUrl).host
        ) : (
          <>
            <ModelLogo
              providerId={item.providerId}
              className="mr-1 inline-block align-text-bottom"
            />
            {providerName(item.providerId)}
          </>
        )}
        {tr(". Charges may apply.")}
      </p>
      {test.isError && (
        <p role="alert" className="text-destructive">
          {errorText(test.error)}
        </p>
      )}
      {test.isSuccess && <p role="status">{tr("Connection successful.")}</p>}
      <Button
        size="sm"
        type="submit"
        disabled={test.isPending || !model.trim()}
      >
        {test.isPending && <Spinner />}
        {tr("Test connection")}
      </Button>
    </form>
  );
}

/** Keep the write-only credential only while the destination is unchanged. */
function ConnectionForm({
  provider,
  item,
  busy,
  setBusy,
  onClose,
  onSaved,
}: {
  provider: string;
  item?: Connection;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { t: tr } = useTranslation();

  const [key, setKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(item?.baseUrl ?? "");
  const changed = baseUrl.trim() !== (item?.baseUrl ?? "");
  const needsKey = !item || changed;
  const [label, setLabel] = useState(item?.label ?? "");
  const [error, setError] = useState("");
  const name = providerName(provider);
  /** Save only this connection. A failed write leaves the form open for correction. */
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api(item ? "/model-connections/" + item.id : "/model-connections", {
        method: item ? "PATCH" : "POST",
        body: JSON.stringify({
          ...(!item && { providerId: provider }),
          ...(changed && { baseUrl: baseUrl.trim() }),
          label: label.trim() || name,
          ...(key.trim() ? { apiKey: key.trim() } : {}),
        }),
      });
      onSaved();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="connection-form pt-3 pb-1"
      aria-label={tr("{{name}} connection", { name })}
      onSubmit={save}
    >
      <Label>
        {tr("Base URL (optional)")}
        <Input
          type="url"
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          placeholder={tr("Default {{name}} endpoint", { name })}
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
        />
        <span className="text-xs font-normal text-muted-foreground">
          {tr(
            "For a gateway, enter its API root, e.g. https://gateway.example.com/v1",
          )}
        </span>
      </Label>
      <Label>
        {tr("API key")}
        <Input
          autoFocus
          disabled={busy}
          type="password"
          autoComplete="off"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          required={needsKey}
          placeholder={
            !needsKey
              ? tr("Leave blank to keep the current key")
              : baseUrl.trim()
                ? tr("Gateway API key")
                : tr("{{name}} API key", { name })
          }
        />
      </Label>
      <Label>
        {tr("Connection name (optional)")}
        <Input
          disabled={busy}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={name}
        />
      </Label>
      {error && (
        <Alert variant="destructive" className="error-bar">
          {error}
        </Alert>
      )}
      <div className="form-actions">
        <Button disabled={busy} type="button" onClick={onClose}>
          {tr("Cancel")}
        </Button>
        <Button
          variant="default"
          type="submit"
          disabled={busy || (needsKey && !key.trim())}
        >
          {busy && <Spinner aria-hidden="true" />}
          {busy ? tr("Saving…") : tr("Save connection")}
        </Button>
      </div>
    </form>
  );
}
