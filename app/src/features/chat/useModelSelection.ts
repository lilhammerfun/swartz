"use client";
/** Share masked catalogs across composers while keeping each thread's selection independent. */
import { useState } from "react";
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, errorText } from "@/lib/api";
import type { Connection, Run } from "@/lib/types";
import {
  currentModel,
  groupConnections,
  type ModelGroup,
  type ModelChoice,
} from "./model-options";
import type { ModelPickerProps } from "./ModelPicker";

/** Masked connection data and the account's explicit choice for new chats. */
type CatalogSettings = {
  /** Only connections owned by the signed-in account. */
  items: Connection[];
  /** Null until the user selects a default or after that connection is deleted. */
  defaultModel: ModelChoice | null;
};

/** Recover this tab's choice for one draft or existing conversation. */
function sessionChoice(scope: string): ModelChoice | undefined {
  try {
    const saved = JSON.parse(
      sessionStorage.getItem("swartz-model:" + scope) ?? "null",
    );
    if (
      typeof saved?.connectionId === "string" &&
      typeof saved.modelId === "string"
    )
      return saved;
  } catch {
    // Restricted storage must not prevent chatting.
  }
}

/** Only the settings picker can write the account default. */
export function useModelSelection(
  onError: (message: string) => void,
  enabled = true,
) {
  const client = useQueryClient();
  const [choices, setChoices] = useState<Record<string, ModelChoice>>({});
  const connections = useQuery({
    enabled,
    queryKey: ["model-connections"],
    queryFn: ({ signal }) =>
      api<CatalogSettings>("/model-connections", { signal }),
  });
  const saveDefault = useMutation({
    mutationFn: (choice: ModelChoice) =>
      api<void>(
        "/model-connections/" + choice.connectionId + "/default-model",
        {
          method: "PUT",
          keepalive: true,
          body: JSON.stringify({ modelId: choice.modelId }),
        },
      ),
    async onSuccess(_, choice) {
      await client.cancelQueries({ queryKey: ["model-connections"] });
      client.setQueryData<CatalogSettings>(
        ["model-connections"],
        (previous) => previous && { ...previous, defaultModel: choice },
      );
    },
    onError: (failure) => onError(errorText(failure)),
  });
  const preferred = saveDefault.isPending
    ? saveDefault.variables
    : connections.data?.defaultModel;
  const items = connections.data?.items ?? [];
  const ordered = groupConnections(items);
  const catalogs = useQueries({
    queries: ordered.map(({ id }) => ({
      enabled,
      queryKey: ["catalog", id],
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<Pick<ModelGroup, "models" | "webConnection">>(
          "/model-connections/" + id + "/capabilities",
          { signal },
        ),
    })),
  });
  const groups: ModelGroup[] = ordered.map((connection, index) => {
    const catalog = catalogs[index];
    return {
      connection,
      models: catalog.data?.models ?? [],
      webConnection: catalog.data?.webConnection,
      loading: catalog.isLoading,
      error: catalog.error ? errorText(catalog.error) : undefined,
    };
  });
  /** A saved connection can change capabilities without changing its ID. */
  function refreshConnections() {
    void client.invalidateQueries({ queryKey: ["model-connections"] });
    void client.invalidateQueries({ queryKey: ["catalog"] });
    void client.invalidateQueries({ queryKey: ["web-settings"] });
  }
  /** Reopen against the server's current snapshot, or retry one failed connection immediately. */
  function readCatalog(id?: string) {
    void client.refetchQueries(
      id
        ? { queryKey: ["catalog", id] }
        : { queryKey: ["catalog"], type: "active", stale: true },
      { cancelRefetch: false },
    );
  }

  /** Keep a local override until its draft is consumed or the tab closes. */
  function selectModel(scope: string, choice?: ModelChoice) {
    setChoices((previous) => {
      const next = { ...previous };
      if (choice) next[scope] = choice;
      else delete next[scope];
      return next;
    });
    try {
      const key = "swartz-model:" + scope;
      if (choice) sessionStorage.setItem(key, JSON.stringify(choice));
      else sessionStorage.removeItem(key);
    } catch {
      // The in-memory choice remains usable when storage is restricted.
    }
  }
  /** Share catalog controls while keeping the write destination explicit. */
  function picker(
    current: ModelChoice | undefined,
    onSelect: ModelPickerProps["onSelect"],
  ): ModelPickerProps {
    return {
      groups,
      connectionsLoading: connections.isPending,
      connectionsError: connections.error
        ? errorText(connections.error)
        : undefined,
      onRetryConnections: () => void connections.refetch(),
      connectionId: current?.connectionId ?? "",
      value: current?.modelId ?? "",
      onSelect,
      onReload: readCatalog,
    };
  }
  /** A draft or thread can override the saved default without changing it. */
  function modelSelection(scope: string, last?: Run): ModelPickerProps {
    const selected = choices[scope] ?? sessionChoice(scope);
    const current = currentModel(
      groups,
      selected,
      last,
      connections.data?.defaultModel,
    );
    return picker(current, (choice) => selectModel(scope, choice));
  }
  const connectionSettings = {
    defaultPicker: {
      ...picker(currentModel(groups, preferred ?? undefined), (choice) =>
        saveDefault.mutate(choice),
      ),
      disabled: saveDefault.isPending,
    },
    items,
    groups,
    onChanged: refreshConnections,
    refreshError: connections.error ? errorText(connections.error) : "",
    refreshing: connections.isFetching,
  };
  return {
    modelSelection,
    selectModel,
    connectionSettings,
  };
}
