"use client";

/** Manage each provider's saved connections inline. A key lives only in the active form. */
import { useTranslation } from "react-i18next";
import { useEffect, useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { IconSearch } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Dialog as RadixDialog } from "radix-ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { InlineEmpty } from "@/components/EmptyState";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorText } from "@/lib/api";
import { useConfirmation } from "@/components/ui/controls";
import ModelLogo from "@/features/chat/ModelLogo";
import ModelPicker, {
  type ModelPickerProps,
} from "@/features/chat/ModelPicker";
import { SettingRow } from "./SettingsLayout";
import {
  pickerGroups,
  providerName,
  type ModelGroup,
} from "@/features/chat/model-options";
import type { Connection } from "@/lib/types";

/** Show connected providers first. The server decides which new connections are supported. */
export default function Connections({
  defaultPicker,
  items,
  groups,
  onChanged,
  refreshError,
  refreshing,
}: {
  defaultPicker: ModelPickerProps;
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
    connectionId?: string;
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
  /** Refresh masked connection details after the write-only editor closes. */
  function savedConnection() {
    setEditor(undefined);
    onChanged();
  }
  const configured = Array.from(new Set(items.map((item) => item.providerId)));
  // A background refresh disables edits but keeps the last provider list visible.
  const available =
    defaultPicker.connectionsLoading || refreshError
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
      {items.length > 0 && (
        <SettingRow
          label={tr("Default chat model")}
          hint={tr("Changing models in a chat only affects that chat.")}
        >
          <ModelPicker {...defaultPicker} inSettings />
        </SettingRow>
      )}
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
      {((!providers && !loadError) || defaultPicker.connectionsLoading) && (
        <Skeleton
          className="h-14 w-full"
          role="status"
          aria-label={tr("Loading providers")}
        />
      )}
      {providers &&
        !defaultPicker.connectionsLoading &&
        !refreshError &&
        !visible.length && (
          <InlineEmpty>
            {query
              ? tr("No matching providers.")
              : tr("No providers available.")}
          </InlineEmpty>
        )}
      <ul
        aria-label={tr("Model providers")}
        aria-busy={refreshing}
        className="divide-y border-y empty:border-none"
      >
        {visible.map((id) => {
          const name = providerName(id);
          const connections = items.filter((item) => item.providerId === id);
          const adding = editor?.provider === id && !editor.connectionId;
          return (
            <li key={id}>
              <div className="flex min-h-14 items-center justify-between gap-3 py-3">
                <h2 className="flex min-w-0 items-center gap-2">
                  <ModelLogo providerId={id} className="size-5" />
                  {name}
                </h2>
                {!connections.length && !adding && providers?.includes(id) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !!editor}
                    onClick={() => setEditor({ provider: id })}
                  >
                    {tr("Configure")}
                  </Button>
                )}
              </div>
              {(adding || connections.length > 0) && (
                <div className="pb-4 sm:pl-7">
                  {adding && (
                    <ConnectionForm
                      provider={id}
                      busy={saving}
                      setBusy={setSaving}
                      onClose={() => setEditor(undefined)}
                      onSaved={savedConnection}
                    />
                  )}

                  <div className="divide-y">
                    {connections.map((item) => {
                      const group = groups.find(
                        (g) => g.connection.id === item.id,
                      );
                      const alias = item.label !== name && item.label !== id;
                      const editing = editor?.connectionId === item.id;
                      return (
                        <section
                          key={item.id}
                          className="grid min-w-0 gap-3 py-4 first:pt-0 last:pb-0"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
                            <div className="min-w-0">
                              <h3 className="flex flex-wrap items-baseline gap-x-2 font-medium">
                                {alias ? item.label : tr("API key")}
                                <span className="font-normal text-muted-foreground tabular-nums">
                                  ••••{item.keySuffix}
                                </span>
                              </h3>
                              {item.baseUrl && (
                                <p className="text-xs text-muted-foreground">
                                  {item.baseUrl}
                                </p>
                              )}
                            </div>
                            {!editing && (
                              <div className="flex items-center gap-2">
                                <Popover>
                                  <PopoverTrigger asChild>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={busy || !!editor}
                                    >
                                      {tr("Test")}
                                    </Button>
                                  </PopoverTrigger>
                                  <PopoverContent
                                    align="end"
                                    collisionPadding={12}
                                  >
                                    <ConnectionTest
                                      item={item}
                                      models={group?.models ?? []}
                                    />
                                  </PopoverContent>
                                </Popover>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy || !!editor}
                                  onClick={() =>
                                    setEditor({
                                      provider: id,
                                      connectionId: item.id,
                                    })
                                  }
                                >
                                  {tr("Edit")}
                                </Button>
                              </div>
                            )}
                          </div>
                          {editing && (
                            <ConnectionForm
                              provider={id}
                              item={item}
                              busy={saving}
                              setBusy={setSaving}
                              onClose={() => setEditor(undefined)}
                              onSaved={savedConnection}
                              onRemove={() => remove(item)}
                            />
                          )}
                          {group && (
                            <ModelVisibility
                              group={group}
                              disabled={busy || !!editor}
                              onChanged={onChanged}
                            />
                          )}
                        </section>
                      );
                    })}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {confirmation.dialog}
    </>
  );
}

/** Show only saved chat choices. Each opening starts a fresh draft for this key. */
function ModelVisibility({
  group,
  disabled,
  onChanged,
}: {
  group: ModelGroup;
  disabled: boolean;
  onChanged: () => void;
}) {
  const { t: tr } = useTranslation();
  const { connection, models } = group;
  const [open, setOpen] = useState(false);
  const visible = pickerGroups([group])[0]?.models ?? [];
  if (group.loading) return <Skeleton className="h-8" />;
  if (group.error) return <p role="alert">{group.error}</p>;
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 border-t pt-3 text-sm">
      <div className="min-w-0 flex-1 basis-48">
        <h3 className="font-medium">{tr("Show in chat")}</h3>
        <p className="mt-1 max-h-24 overflow-y-auto text-muted-foreground wrap-anywhere">
          {!visible.length
            ? tr("No visible models")
            : connection.visibleModelIds == null && models.length > 6
              ? tr("All {{total}} models", { total: models.length })
              : visible.map((m) => m.id).join(", ")}
        </p>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <RadixDialog.Trigger asChild>
          <Button size="sm" variant="outline" disabled={disabled}>
            {tr("Choose models")}
          </Button>
        </RadixDialog.Trigger>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader className="pr-6">
            <DialogTitle>{tr("Choose models")}</DialogTitle>
            <DialogDescription>
              {tr(
                "Choose which {{name}} models appear in chat for the key ending in {{suffix}}.",
                {
                  name: providerName(connection.providerId),
                  suffix: connection.keySuffix,
                },
              )}
            </DialogDescription>
          </DialogHeader>
          <ModelSelectionForm
            group={group}
            onClose={() => setOpen(false)}
            onSaved={() => {
              setOpen(false);
              onChanged();
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Keep search and unsaved choices inside the dialog so dismissal discards them. */
function ModelSelectionForm({
  group,
  onClose,
  onSaved,
}: {
  group: ModelGroup;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t: tr } = useTranslation();
  const { connection, models } = group;
  const saved = connection.visibleModelIds;
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<Set<string> | null>(() =>
    saved ? new Set(saved) : null,
  );
  const dirty = selection
    ? !saved ||
      selection.size !== saved.length ||
      saved.some((id) => !selection.has(id))
    : saved != null;
  const save = useMutation({
    mutationFn: () =>
      api<void>("/model-connections/" + connection.id + "/visible-models", {
        method: "PUT",
        body: JSON.stringify({ modelIds: selection ? [...selection] : null }),
      }),
    onSuccess: onSaved,
  });
  /** The first exclusion switches from following the catalog to a fixed list. */
  function toggle(id: string) {
    const next = new Set(selection ?? models.map((m) => m.id));
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelection(next);
  }
  const filter = query.trim().toLowerCase();
  const matches = models.filter((m) =>
    (m.id + " " + m.label).toLowerCase().includes(filter),
  );
  return (
    <fieldset disabled={save.isPending} className="grid min-w-0 gap-2 text-sm">
      <legend className="sr-only">{tr("Show in chat")}</legend>
      <Input
        type="search"
        placeholder={tr("Search models")}
        aria-label={tr("Search models")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <span className="text-xs text-muted-foreground">
          {selection
            ? tr("{{total}} selected", { total: selection.size })
            : tr("All models, including new ones")}
        </span>
        <div className="flex gap-3 text-xs">
          {selection && (
            <Button
              size="sm"
              variant="link"
              className="h-auto px-0 text-xs"
              onClick={() => setSelection(null)}
            >
              {tr("Show all")}
            </Button>
          )}
          {(!selection || selection.size > 0) && (
            <Button
              size="sm"
              variant="link"
              className="h-auto px-0 text-xs"
              onClick={() => setSelection(new Set())}
            >
              {tr("Clear selection")}
            </Button>
          )}
        </div>
      </div>
      <div className="max-h-[min(40dvh,22rem)] overflow-y-auto border-y py-1">
        {!matches.length && (
          <InlineEmpty>{tr("No matching models")}</InlineEmpty>
        )}
        {matches.map(({ id }) => (
          <label
            key={id}
            className="flex cursor-pointer items-center gap-2 p-2 hover:bg-accent"
          >
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-primary"
              disabled={save.isPending}
              checked={!selection || selection.has(id)}
              onChange={() => toggle(id)}
            />
            <span className="wrap-anywhere">{id}</span>
          </label>
        ))}
      </div>
      {save.isError && (
        <p role="alert" className="text-destructive">
          {errorText(save.error)}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
        <Button size="sm" variant="ghost" onClick={onClose}>
          {tr("Cancel")}
        </Button>
        <Button
          size="sm"
          variant="default"
          disabled={!dirty}
          onClick={() => save.mutate()}
        >
          {save.isPending && <Spinner />}
          {tr("Save changes")}
        </Button>
      </div>
    </fieldset>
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
            className="pl-9 pr-20"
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
                  size="sm"
                  className="absolute right-0"
                  aria-label={tr("Choose a test model")}
                  disabled={test.isPending}
                >
                  {tr("Models")}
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
  onRemove,
}: {
  provider: string;
  item?: Connection;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onSaved: () => void;
  onRemove?: () => void;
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
      className="connection-form pt-1 pb-3"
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
        {onRemove && (
          <Button
            className="mr-auto text-destructive"
            variant="ghost"
            type="button"
            disabled={busy}
            onClick={onRemove}
          >
            {tr("Remove connection")}
          </Button>
        )}
        <div className="flex flex-wrap justify-end gap-2">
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
      </div>
    </form>
  );
}
