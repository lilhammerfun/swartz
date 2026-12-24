"use client";
/** Share masked catalogs across composers while keeping each thread's selection independent. */
import { useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errorText } from "@/lib/api";
import type { Connection, Run } from "@/lib/types";
import {
  currentModel,
  groupConnections,
  type ModelGroup,
  type ModelChoice,
} from "./model-options";
import type { ModelPickerProps } from "./ModelPicker";

/** Keep account configuration separate from the choices made while composing messages. */
export function useModelSelection() {
  const client = useQueryClient();
  const [choices, setChoices] = useState<Record<string, ModelChoice>>({});
  const connections = useQuery({
    queryKey: ["model-connections"],
    queryFn: async ({ signal }) =>
      (await api<{ items: Connection[] }>("/model-connections", { signal }))
        .items,
  });
  const items = connections.data ?? [];
  const ordered = groupConnections(items);
  const catalogs = useQueries({
    queries: ordered.map(({ id }) => ({
      queryKey: ["catalog", id],
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<Pick<ModelGroup, "models">>(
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

  /** Take a copy at creation so selecting another model in the child cannot change the parent. */
  function selectModel(scope: string, choice: ModelChoice) {
    setChoices((previous) => ({ ...previous, [scope]: choice }));
  }
  /** Resolve a saved choice before offering a default for a new conversation. */
  function modelSelection(scope: string, last?: Run): ModelPickerProps {
    const current = currentModel(groups, choices[scope], last);
    return {
      groups,
      connectionsLoading: connections.isPending,
      connectionsError: connections.error
        ? errorText(connections.error)
        : undefined,
      onRetryConnections: () => void connections.refetch(),
      connectionId: current?.connectionId ?? "",
      value: current?.modelId ?? "",
      onSelect: (choice) => selectModel(scope, choice),
      onReload: readCatalog,
    };
  }
  const connectionSettings = {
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
