/** Model choices always travel with the account connection that serves them. */
import type { Connection, Run } from "../../lib/types.ts";

/** A provider-native ID and its billing connection form one indivisible choice. */
export type ModelChoice = {
  /** Opaque ID of the account's saved credential. */
  connectionId: string;
  /** Exact native identifier, including any slash inside a gateway model ID. */
  modelId: string;
};

/** Only the public reference may be pinned to the user's opt-in. */
export type WebConnection = {
  provider: "deepseek" | "tavily";
  connectionId: string;
};

/** One connection's independently loaded catalog, without any credential values. */
export type ModelGroup = {
  /** Public, masked summary of the saved connection. */
  connection: Connection;
  /** Active text models from the provider catalog. */
  models: { id: string; label: string; tools?: boolean; efforts?: string[] }[];
  /** Tools configured on this server. The selected model must also support tool calls. */
  tools?: string[];
  /** Effective provider for this connection, absent when no personal route is set. */
  webConnection?: WebConnection | null;
  /** A failed catalog does not prevent using other connections. */
  error?: string;
  /** A refresh can keep the user's previous selection visible. */
  loading?: boolean;
};

// These are display spellings only. The server's registry determines which providers exist.
const displayNames: Record<string, string> = {
  "azure.openai": "Azure OpenAI",
  copilot: "GitHub Copilot",
  deepseek: "DeepSeek",
  "gcp.gemini": "Google Gemini",
  huggingface: "Hugging Face",
  minimax: "MiniMax",
  openai: "OpenAI",
  opencode: "OpenCode",
  "opencode-go": "OpenCode Go",
  openrouter: "OpenRouter",
  xai: "xAI",
  xiaomimimo: "Xiaomi MiMo",
  zai: "Z.ai",
};

/** Use public brand spellings without changing any API identifiers. */
export function providerName(id: string) {
  return displayNames[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
}

/** Normalize old default labels and new display names without changing a saved alias. */
function displayLabel(connection: Connection) {
  const provider = providerName(connection.providerId);
  return [provider, connection.providerId].includes(connection.label)
    ? connection.baseUrl
      ? provider + " · " + new URL(connection.baseUrl).host
      : provider
    : provider + " · " + connection.label;
}

/** Distinguish saved keys with identical visible labels, even across default name spellings. */
export function connectionName(connection: Connection, items: Connection[]) {
  const label = displayLabel(connection);
  const duplicate = items.some(
    (item) =>
      item.id !== connection.id &&
      item.providerId === connection.providerId &&
      displayLabel(item) === label,
  );
  return duplicate
    ? label + " · ••••" + (connection.keySuffix || connection.id.slice(0, 4))
    : label;
}

/** Keep keys for the same provider together, preserving the account's original default. */
export function groupConnections(connections: Connection[]) {
  return Array.from(
    Map.groupBy(connections, (c) => c.providerId).values(),
  ).flat();
}

/** Restore a thread's own route, including custom IDs. A removed credential
 * requires a new choice instead of billing another connection automatically. */
export function currentModel(
  groups: ModelGroup[],
  selected?: ModelChoice,
  last?: Run,
): ModelChoice | undefined {
  const choice =
    selected ??
    (last?.connectionId && last.modelId
      ? { connectionId: last.connectionId, modelId: last.modelId }
      : undefined);
  if (choice) {
    return groups.some((group) => group.connection.id === choice.connectionId)
      ? choice
      : undefined;
  }
  const first = groups[0];
  return first?.models.length
    ? { connectionId: first.connection.id, modelId: first.models[0].id }
    : undefined;
}
