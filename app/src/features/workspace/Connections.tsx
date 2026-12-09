"use client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { NativeSelectOption } from "@/components/ui/native-select";
import { Label } from "@/components/ui/label";
import { Alert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";
/** Account-owned BYOK settings; API keys are write-only and never reconstructed from summaries. */
import { useEffect, useState } from "react";
import { api, errorText } from "@/lib/api";
import { Dialog, IconButton, useConfirmation } from "@/components/ui/controls";
import { IconPencil, IconTrash } from "@tabler/icons-react";
import type { Connection } from "@/lib/types";
/** Manage server-stored credentials without displaying saved plaintext keys. */
export default function Connections({
  items,
  onChanged,
  onClose,
}: {
  items: Connection[];
  onChanged: () => void;
  onClose: () => void;
}) {
  const [providers, setProviders] = useState<{ id: string; label: string }[]>(
    [],
  );
  const [provider, setProvider] = useState("");
  const [key, setKey] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [providerError, setProviderError] = useState("");
  const [readAttempt, setReadAttempt] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const confirmation = useConfirmation();
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setProviderError("");
    api<{ items: { id: string; label: string }[] }>("/model-providers")
      .then((data) => {
        if (!alive) return;
        setProviders(data.items);
        setProvider(
          data.items.find((p) => p.id === "openai")?.id ??
            data.items[0]?.id ??
            "",
        );
      })
      .catch((e) => {
        if (alive) setProviderError(errorText(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [readAttempt]);
  /** Save or replace credentials, then immediately remove plaintext from component state. */
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(
        editing ? `/model-connections/${editing}` : "/model-connections",
        {
          method: editing ? "PATCH" : "POST",
          body: JSON.stringify({
            providerId: provider,
            label: label || provider,
            ...(key ? { apiKey: key } : {}),
          }),
        },
      );
      setKey("");
      setLabel("");
      setEditing(null);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  /** Removing a credential requires confirmation but never removes learning content. */
  function remove(item: Connection) {
    confirmation.confirm({
      title: `Remove “${item.label}”?`,
      description:
        "You will no longer be able to send messages with this connection. Existing chats and notes will be kept.",
      label: "Remove connection",
      action: async () => {
        await api(`/model-connections/${item.id}`, { method: "DELETE" });
        if (editing === item.id) {
          setEditing(null);
          setKey("");
          setLabel("");
        }
        onChanged();
      },
    });
  }
  return (
    <>
      <Dialog
        title="Model connections"
        description="Your API key is stored on our server to call the selected model. Your provider bills your account directly."
        onClose={onClose}
        busy={busy}
        className="settings-modal"
      >
        <div className="connection-list">
          {items.map((item) => (
            <div key={item.id}>
              <span>
                <strong>{item.label}</strong>
                <small>
                  {item.providerId} · ••••{item.keySuffix}
                </small>
              </span>
              <IconButton
                label={`Edit ${item.label}`}
                disabled={busy}
                onClick={() => {
                  setEditing(item.id);
                  setLabel(item.label);
                  setProvider(item.providerId);
                  setKey("");
                }}
              >
                <IconPencil size={16} />
              </IconButton>
              <IconButton
                label={`Remove ${item.label}`}
                disabled={busy}
                onClick={() => remove(item)}
              >
                <IconTrash size={16} />
              </IconButton>
            </div>
          ))}
        </div>
        <form onSubmit={save}>
          <h3>{editing ? "Edit connection" : "Add connection"}</h3>
          <Label>
            Provider
            {loading ? (
              <Skeleton
                className="h-8 w-full"
                role="status"
                aria-label="Loading providers"
              />
            ) : (
              <NativeSelect
                value={provider}
                disabled={!!editing}
                onChange={(e) => setProvider(e.target.value)}
              >
                {providers.map((p) => (
                  <NativeSelectOption key={p.id} value={p.id}>
                    {p.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )}
          </Label>
          {providerError && (
            <Alert variant="destructive" className="error-bar">
              Unable to load providers: {providerError}
              <Button
                type="button"
                variant="ghost"
                onClick={() => setReadAttempt((value) => value + 1)}
              >
                Reload
              </Button>
            </Alert>
          )}
          <Label>
            Name
            <Input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={provider}
            />
          </Label>
          <Label>
            API Key
            <Input
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              required={!editing}
              placeholder={
                editing
                  ? "Leave blank to keep the current key"
                  : "Paste your API key"
              }
            />
          </Label>
          {error && (
            <Alert variant="destructive" className="error-bar">
              {error}
            </Alert>
          )}
          <div className="form-actions">
            {editing && (
              <Button
                variant="outline"
                disabled={busy}
                type="button"
                onClick={() => {
                  setEditing(null);
                  setKey("");
                  setLabel("");
                }}
              >
                Cancel editing
              </Button>
            )}
            <Button
              variant="outline"
              type="submit"
              disabled={busy || loading || !!providerError || !provider}
            >
              {busy && <Spinner aria-hidden="true" />}
              {busy ? "Saving…" : "Save connection"}
            </Button>
          </div>
        </form>
      </Dialog>
      {confirmation.dialog}
    </>
  );
}
