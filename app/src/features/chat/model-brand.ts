/** Resolve display-only brand marks without sending connection names or model IDs to a CDN. */

// Each key is a local symbol. The aliases include Rig provider IDs, gateway
// namespaces and model families, which need not be the same on a single route.
const aliases: Record<string, string[]> = {
  anthropic: [],
  azure: ["azure.openai"],
  cohere: ["command", "c4ai"],
  githubcopilot: ["copilot"],
  deepseek: ["deepseek-ai"],
  doubleword: [],
  gemini: ["gcp.gemini"],
  groq: [],
  huggingface: [],
  hyperbolic: [],
  minimax: ["minimaxai"],
  mistral: ["mistralai", "codestral", "ministral", "voxtral", "devstral"],
  moonshot: ["moonshotai"],
  openai: [
    "gpt",
    "chatgpt",
    "o1",
    "o3",
    "o4",
    "codex",
    "dall-e",
    "text-embedding-3",
    "text-embedding-ada",
  ],
  opencode: ["opencode-go"],
  openrouter: [],
  perplexity: ["sonar"],
  together: ["togethercomputer"],
  venice: [],
  xai: ["x-ai"],
  xiaomimimo: ["xiaomi", "mimo"],
  zai: ["z-ai", "zai-org", "glm"],
  tavily: [],
  claude: [],
  gemma: ["google-gemma"],
  google: [],
  grok: [],
  kimi: [],
  meta: ["llama", "meta-llama", "meta-models"],
  qwen: ["qwen2", "qwen3", "qwen4", "text-embedding-qwen3"],
  microsoft: ["phi", "mai"],
  muse: [],
  nvidia: ["nemotron"],
  hunyuan: ["tencent", "hy3", "hy4"],
  bytedance: ["bytedance-seed", "seed"],
  ling: ["inclusionai"],
  baidu: ["ernie"],
  stepfun: ["stepfun-ai", "step"],
  aws: ["amazon"],
  flux: ["black-forest-labs"],
  stability: ["stabilityai", "sd1", "sd2", "sdxl", "sdxl1"],
  liquid: ["lfm"],
  aionlabs: ["aion-labs", "aion"],
  nousresearch: [],
  reka: ["rekaai"],
  ibm: ["ibm-granite"],
  baai: ["text-embedding-bge"],
  fireworks: [],
  sakana: [],
  upstage: [],
  morph: [],
  relace: [],
  perceptron: [],
  reflection: [],
  elevenlabs: ["tts-elevenlabs"],
  longcat: [],
};

const marks = new Map<string, string>();
for (const [mark, names] of Object.entries(aliases)) {
  for (const name of [mark, ...names]) marks.set(name, mark);
}

/** Prefer the model family, then its publisher, then the saved provider for opaque IDs. */
export function modelBrand(providerId?: string, modelId?: string) {
  const parts = modelId?.trim().toLowerCase().split("/") ?? [];
  const model = parts.pop() ?? "";
  const publisher = parts.pop()?.replace(/^~/, "");
  // The longest aliases have three parts. Prefer google-gemma over google,
  // and never match partial names like "gptcustom" against "gpt".
  const tokens = model.split(/[-_.:]/, 3);
  while (tokens.length) {
    const mark = marks.get(tokens.join("-"));
    if (mark) return mark;
    tokens.pop();
  }
  return marks.get(publisher ?? "") ?? marks.get(providerId ?? "");
}
