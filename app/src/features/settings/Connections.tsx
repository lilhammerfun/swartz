"use client";

/** Manage each provider's saved connections inline. A key lives only in the active form. */
import { useEffect, useState } from "react";
import {
  IconPencil,
  IconPlus,
  IconSearch,
  IconTrash,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorText } from "@/lib/api";
import { IconButton, useConfirmation } from "@/components/ui/controls";
import { providerName } from "@/features/chat/model-options";
import type { Connection } from "@/lib/types";

/** Show connected providers first. The server decides which new connections are supported. */
export default function Connections({
  items,
  onChanged,
  refreshError,
  refreshing,
}: {
  items: Connection[];
  onChanged: () => void;
  refreshError: string;
  refreshing: boolean;
}) {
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
      title: "Remove “" + item.label + "”?",
      description:
        "This key will no longer be available for new messages. Existing chats and notes will be kept.",
      label: "Remove connection",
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
        .map((item) => item.label)
        .join(" ")
    )
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  const visible = [...configured.sort(), ...available].filter(matches);
  const busy = refreshing || saving;
  return (
    <>
      <p className="muted">
        Connect a provider to use its models in chat. API keys are encrypted on
        the server. Each provider bills you directly.
      </p>
      <label className="relative mb-4 block">
        <IconSearch
          aria-hidden="true"
          className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground"
        />
        <Input
          type="search"
          className="pl-8"
          aria-label="Search providers"
          placeholder="Search providers"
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
          Unable to refresh connections. {refreshError}
          <Button variant="ghost" onClick={onChanged}>
            Reload
          </Button>
        </Alert>
      )}
      {loadError && (
        <Alert variant="destructive" className="error-bar">
          Unable to load providers. {loadError}
          <Button variant="ghost" onClick={() => setAttempt((n) => n + 1)}>
            Reload
          </Button>
        </Alert>
      )}
      {((!providers && !loadError) || (refreshing && !items.length)) && (
        <Skeleton
          className="h-14 w-full"
          role="status"
          aria-label="Loading providers"
        />
      )}
      {providers && !refreshing && !refreshError && !visible.length && (
        <p className="muted">
          {query ? "No matching providers." : "No providers available."}
        </p>
      )}
      <ul
        aria-label="Model providers"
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
                <h2>{name}</h2>
                {providers?.includes(id) && !adding && (
                  <Button
                    size="sm"
                    variant={connections.length ? "ghost" : "outline"}
                    aria-label={
                      connections.length
                        ? "Add another " + name + " key"
                        : "Configure " + name
                    }
                    disabled={busy}
                    onClick={() => setEditor({ provider: id })}
                  >
                    {connections.length ? (
                      <>
                        <IconPlus />
                        Add key
                      </>
                    ) : (
                      "Configure"
                    )}
                  </Button>
                )}
              </div>
              {connections.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-1 py-1 text-sm"
                >
                  <span className="min-w-0 flex-1 truncate" title={item.label}>
                    {item.label}
                  </span>
                  <span className="mr-2 text-muted-foreground tabular-nums">
                    ••••{item.keySuffix}
                  </span>
                  <IconButton
                    label={"Edit " + item.label}
                    disabled={busy}
                    onClick={() => setEditor({ provider: id, item })}
                  >
                    <IconPencil />
                  </IconButton>
                  <IconButton
                    label={"Remove " + item.label}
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

/** Bind the provider at form creation. A blank key on edit keeps the existing encrypted value. */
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
  const [key, setKey] = useState("");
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
      aria-label={name + " connection"}
      onSubmit={save}
    >
      <Label>
        API key
        <Input
          autoFocus
          disabled={busy}
          type="password"
          autoComplete="off"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          required={!item}
          placeholder={
            item
              ? "Leave blank to keep the current key"
              : "Paste your " + name + " API key"
          }
        />
      </Label>
      <Label>
        Connection name (optional)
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
          Cancel
        </Button>
        <Button
          variant="default"
          type="submit"
          disabled={busy || (!item && !key.trim())}
        >
          {busy && <Spinner aria-hidden="true" />}
          {busy ? "Saving…" : "Save connection"}
        </Button>
      </div>
    </form>
  );
}
