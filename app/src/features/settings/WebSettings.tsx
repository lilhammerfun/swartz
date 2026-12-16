"use client";

/** Only direct DeepSeek connections can supply credentials to its official web APIs. */
import { Trans, useTranslation } from "react-i18next";
import { useState, type ComponentProps, type FormEvent } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { IconChevronDown, IconTrash } from "@tabler/icons-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useConfirmation } from "@/components/ui/controls";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import ModelLogo from "@/features/chat/ModelLogo";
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
  const { t: tr } = useTranslation();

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
  const choices = [
    { id: "none", label: tr("Off"), providerId: null },
    ...deepseek.map((item) => ({
      id: item.id,
      label: connectionName(item, deepseek),
      providerId: item.providerId,
    })),
    { id: "tavily", label: "Tavily", providerId: "tavily" },
  ];
  const choice = choices.find((item) => item.id === selected);
  const missing = !choice;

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
      refresh(tr("Web search settings saved."));
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  /** Removing the personal key also clears its selection without switching providers. */
  function removeKey() {
    confirmation.confirm({
      title: tr("Remove the Tavily key?"),
      description: tr(
        "New questions will no longer be able to use this key. Your model connections and chat history will stay unchanged.",
      ),
      label: tr("Remove key"),
      action: async () => {
        await api("/web-settings/tavily", { method: "DELETE" });
        refresh(tr("Tavily key removed."));
      },
    });
  }

  return (
    <>
      <p className="muted">
        {tr(
          "Models that support tools can search and read public pages automatically. Searches and page reads use your provider’s quota.",
        )}
      </p>
      <div className="grid gap-1 border-b pb-5">
        <h2 className="flex items-center gap-2">
          <ModelLogo providerId="deepseek" className="size-5" />
          {tr("Direct DeepSeek connections")}
        </h2>
        <p className="muted">
          {tr("Search uses your chat’s DeepSeek connection automatically.")}
        </p>
      </div>
      <section className="grid gap-4 pt-5" aria-labelledby="other-models">
        <h2 id="other-models">{tr("Gateways and other models")}</h2>
        {settings.error || refreshError ? (
          <Alert variant="destructive" className="error-bar">
            {settings.error ? errorText(settings.error) : refreshError}
            <Button variant="ghost" onClick={onChanged}>
              {tr("Reload")}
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
            <div className="grid min-w-0 gap-2">
              <Label id="web-provider-label" htmlFor="web-provider">
                {tr("Search and page reading")}
              </Label>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    id="web-provider"
                    aria-labelledby="web-provider-label web-provider-value"
                    type="button"
                    disabled={disabled}
                    className="h-9 min-w-0 justify-start font-normal"
                  >
                    {choice?.providerId && (
                      <ModelLogo providerId={choice.providerId} />
                    )}
                    <span id="web-provider-value" className="truncate">
                      {choice?.label ?? tr("Connection removed")}
                    </span>
                    <IconChevronDown className="ml-auto" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="w-(--radix-dropdown-menu-trigger-width)"
                >
                  <DropdownMenuRadioGroup
                    aria-label={tr("Search and page reading")}
                    value={selected}
                    onValueChange={(id) => {
                      if (id === selected) return;
                      setSelection(id);
                      setKey("");
                      setNotice("");
                      setError("");
                    }}
                  >
                    {choices.map(({ id, label, providerId }) => (
                      <DropdownMenuRadioItem key={id} value={id}>
                        {providerId && <ModelLogo providerId={providerId} />}
                        <span className="truncate">{label}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              {!deepseek.length && (
                <p className="muted">
                  <Trans
                    i18nKey="To use DeepSeek here, <connection>add a model connection</connection>."
                    components={{
                      connection: (
                        <Link
                          className="underline"
                          href={settingsHref("connections")}
                        />
                      ),
                    }}
                  />
                </p>
              )}
            </div>
            {selected === "tavily" && (
              <div className="grid gap-2">
                <Label htmlFor="web-tavily">{tr("Tavily API key")}</Label>
                <Input
                  id="web-tavily"
                  type="password"
                  autoComplete="new-password"
                  required={!hasKey}
                  disabled={disabled}
                  placeholder={
                    hasKey ? tr("Leave blank to keep your saved key") : "tvly-…"
                  }
                  value={key}
                  onChange={(event) => {
                    setKey(event.target.value);
                    setNotice("");
                    setError("");
                  }}
                />
                <p className="muted">
                  {tr("Your key is encrypted and saved to your account.")}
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
                {busy && <Spinner />} {tr("Save changes")}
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
              <h2 className="flex items-center gap-2">
                <ModelLogo providerId="tavily" className="size-5" />
                {tr("Saved Tavily key")}
              </h2>
              <p className="muted flex flex-wrap gap-x-3">
                <span>••••{suffix}</span>
                <span>
                  {saved?.provider === "tavily" ? tr("In use") : tr("Inactive")}
                </span>
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={removeKey}
            >
              <IconTrash />
              {tr("Remove key")}
            </Button>
          </div>
        )}
      </section>
      {confirmation.dialog}
    </>
  );
}
