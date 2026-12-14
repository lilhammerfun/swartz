"use client";

/** Only direct DeepSeek connections can supply credentials to its official web APIs. */
import { useState, type ComponentProps, type FormEvent } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { IconTrash } from "@tabler/icons-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useConfirmation } from "@/components/ui/controls";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  connectionName,
  type WebConnection,
} from "@/features/chat/model-options";
import { settingsHref } from "@/features/workspace/navigation";
import { api, errorText } from "@/lib/api";
import type Connections from "./Connections";

/** The encrypted key stays on the server even when another selection is active. */
type Preferences = {
  selected: WebConnection | null;
  tavilyKeySuffix: string | null;
};

/** Use one select for saved model connections, the independent key, and no access. */
export default function WebSettings({
  items,
  refreshing,
  refreshError,
  onChanged,
}: ComponentProps<typeof Connections>) {
  const settings = useQuery({
    queryKey: ["web-settings"],
    queryFn: ({ signal }) => api<Preferences>("/web-settings", { signal }),
  });
  const confirmation = useConfirmation();
  const [selection, setSelection] = useState<string>();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const deepseek = items.filter(
    (item) => item.providerId === "deepseek" && !item.baseUrl,
  );
  const saved = settings.data?.selected;
  const current =
    saved?.provider === "deepseek"
      ? saved.connectionId
      : (saved?.provider ?? "none");
  const selected = selection ?? current;
  const suffix = settings.data?.tavilyKeySuffix;
  const hasKey = suffix != null;
  const changed =
    selected !== current || (selected === "tavily" && !!key.trim());
  const disabled = busy || refreshing || settings.isFetching;
  const missing =
    selected !== "none" &&
    selected !== "tavily" &&
    !deepseek.some((item) => item.id === selected);

  /** Discard plaintext after a successful write and refresh the capabilities of open chats. */
  function refresh(message: string) {
    setKey("");
    setSelection(undefined);
    setError("");
    setNotice(message);
    onChanged();
  }

  /** Leave the secret out when reactivating a saved key. */
  async function save(event: FormEvent) {
    event.preventDefault();
    if (disabled || missing || !changed) return;
    setBusy(true);
    setError("");
    setNotice("");
    const input =
      selected === "tavily"
        ? { provider: "tavily", apiKey: key.trim() || undefined }
        : selected === "none"
          ? { provider: "none" }
          : { provider: "deepseek", connectionId: selected };
    try {
      await api("/web-settings", {
        method: "PUT",
        body: JSON.stringify(input),
      });
      refresh("Web search settings saved.");
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  /** Removing the personal key also clears its selection without switching providers. */
  function removeKey() {
    confirmation.confirm({
      title: "Remove the Tavily key?",
      description:
        "New questions will no longer be able to use this key. Your model connections and chat history will stay unchanged.",
      label: "Remove key",
      action: async () => {
        await api("/web-settings/tavily", { method: "DELETE" });
        refresh("Tavily key removed.");
      },
    });
  }

  return (
    <>
      <p className="muted">
        Choose Web from the + menu for each question. Searches and page reads
        use your provider’s quota.
      </p>
      <div className="grid gap-1 border-b pb-5">
        <h2>Direct DeepSeek connections</h2>
        <p className="muted">
          Web uses the same DeepSeek connection as your chat.
        </p>
      </div>
      <section className="grid gap-4 pt-5" aria-labelledby="other-models">
        <h2 id="other-models">Gateways and other models</h2>
        {settings.error || refreshError ? (
          <Alert variant="destructive" className="error-bar">
            {settings.error ? errorText(settings.error) : refreshError}
            <Button variant="ghost" onClick={onChanged}>
              Reload
            </Button>
          </Alert>
        ) : !settings.data || (refreshing && !items.length) ? (
          <div aria-busy="true" className="grid gap-3">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-8 w-24" />
          </div>
        ) : (
          <form className="connection-form" onSubmit={save}>
            <div className="grid gap-2 [&_[data-slot=native-select-wrapper]]:w-full">
              <Label htmlFor="web-provider">Search and page reading</Label>
              <NativeSelect
                id="web-provider"
                value={selected}
                disabled={disabled}
                className="h-9 truncate py-1"
                onChange={(event) => {
                  setSelection(event.target.value);
                  setKey("");
                  setNotice("");
                  setError("");
                }}
              >
                <NativeSelectOption value="none">Off</NativeSelectOption>
                {deepseek.map((item) => (
                  <NativeSelectOption value={item.id} key={item.id}>
                    {connectionName(item, deepseek)}
                  </NativeSelectOption>
                ))}
                {missing && (
                  <NativeSelectOption value={selected} disabled>
                    Connection removed
                  </NativeSelectOption>
                )}
                <NativeSelectOption value="tavily">Tavily</NativeSelectOption>
              </NativeSelect>
              {!deepseek.length && (
                <p className="muted">
                  To use DeepSeek here,{" "}
                  <Link
                    className="underline"
                    href={settingsHref("connections")}
                  >
                    add a model connection
                  </Link>
                  .
                </p>
              )}
            </div>
            {selected === "tavily" && (
              <div className="grid gap-2">
                <Label htmlFor="web-tavily">Tavily API key</Label>
                <Input
                  id="web-tavily"
                  type="password"
                  autoComplete="new-password"
                  required={!hasKey}
                  disabled={disabled}
                  placeholder={
                    hasKey ? "Leave blank to keep your saved key" : "tvly-…"
                  }
                  value={key}
                  onChange={(event) => {
                    setKey(event.target.value);
                    setNotice("");
                    setError("");
                  }}
                />
                <p className="muted">
                  Your key is encrypted and saved to your account.
                </p>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                disabled={
                  disabled ||
                  !changed ||
                  missing ||
                  (selected === "tavily" && !hasKey && !key.trim())
                }
              >
                {busy && <Spinner />} Save changes
              </Button>
              <span className="muted" role="status">
                {notice}
              </span>
            </div>
            {error && <Alert variant="destructive">{error}</Alert>}
          </form>
        )}
        {hasKey && (
          <div className="settings-row border-t pt-4">
            <div>
              <h2>Saved Tavily key</h2>
              <p className="muted">
                ••••{suffix} ·{" "}
                {saved?.provider === "tavily" ? "In use" : "Inactive"}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={removeKey}
            >
              <IconTrash />
              Remove key
            </Button>
          </div>
        )}
      </section>
      {confirmation.dialog}
    </>
  );
}
