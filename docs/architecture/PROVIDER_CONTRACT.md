# Provider Contract & Internal Interface Boundaries (Stage 1 — S1A–S1C)

**Baseline Foundation:** `libre-webui/libre-webui` `v0.47.0` (`686b7ee98f1830c1c61d3c714f832732411e38b5`, Apache-2.0)  
**Stage 1 Branch:** `feat/stage-1-providers` (isolated gateway module at `backend/src/services/gateway/`)  
**Design Rule:** Preserve existing upstream `/api/*`, `/v1/*`, `plugins/gemini.json`, and `backend/src/utils/geminiProtocol.ts` without introducing `@google/genai` or a parallel provider framework.

---

## 1. Upstream Plugin Manifests

### 1.1 Google Gemini (`plugins/gemini.json` — Unmodified Upstream)
Uses Libre WebUI's native `generateContent` / `streamGenerateContent?alt=sse` implementation via `backend/src/utils/geminiProtocol.ts`:
- Auth header: `x-goog-api-key` (prefix `""`, server-side env `GEMINI_API_KEY`).
- Endpoint template: `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`.
- `model_reasoning` flags declared per model (e.g., `gemma-4-31b-it`, `gemma-4-26b-a4b-it`).
- Optional `capabilities.decision` (`gemini-decision-1` at `/v1beta/decisions`).

### 1.2 NVIDIA NIM (`plugins/nvidia.json` — Added in S1B)
Conforms to Libre WebUI `v0.47.0`'s OpenAI-compatible plugin manifest schema:
- `id`: `"nvidia"`, `type`: `"completion"`, `api_mode`: `"chat_completions"`.
- Default hosted `base_url`: `https://integrate.api.nvidia.com/v1`.
- Default hosted `endpoint`: `https://integrate.api.nvidia.com/v1/chat/completions`.
- Auth: `Authorization: Bearer <NVIDIA_API_KEY>` (server-side env `NVIDIA_API_KEY`).
- Configurable `base_url` and `endpoint` variables support self-hosted NVIDIA NIM deployments.
- Initial `model_map`: `meta/llama-3.3-70b-instruct`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, `deepseek-ai/deepseek-r1`.
- Intentionally omits unverified `vision` / `tools` capability flags so the registry does not fabricate support from model names.

---

## 2. Verified `geminiProtocol.ts` Integration Nuances (S1A)

Direct audit and unit testing against Libre WebUI `v0.47.0` confirmed the following exact signatures and return shapes:

- `toGeminiContents(messages, model)` **requires 2 arguments** (the model name selects model-specific history/thinking handling).
- `toGeminiTools(tools)` accepts flat `ProviderToolSpec[]` (`{ name, description, parameters }`), not OpenAI `{ type: "function", function: ... }` wrappers.
- `readGeminiModelListing(models)` accepts the **array** of model objects directly, not `{ models }`.
- `listGeminiModels(modelsEndpoint, fetchPage)` accepts a callback fetcher and appends `?pageSize=1000`.
- `streamGeminiResponse(response, model)` yields:
  - `{ type: 'content', content }`
  - `{ type: 'reasoning', content }`
  - `{ type: 'tool_call', toolCall }`
  - `{ type: 'usage', usage: { promptTokens, completionTokens, totalTokens } }` (**camelCase**)
  - `{ type: 'done', finishReason }`
- `convertGeminiResponse(geminiResponse, model)` returns OpenAI-style `choices[0].message` with **snake_case** `usage` (`prompt_tokens`, `completion_tokens`, `total_tokens`).
- `GeminiNativeAdapter` normalizes both shapes into `NormalizedChatResponse` / `NormalizedStreamEvent` with camelCase `NormalizedUsage`.

---

## 3. Isolated Gateway Contract (`backend/src/services/gateway/contract.ts`)

### 3.1 Protocols & Adapter Interface
```ts
export type ProviderProtocol = 'gemini-native' | 'nvidia-nim' | 'openai-compatible';

export interface ProviderAuthConfig {
  mode: 'none' | 'bearer' | 'header';
  headerName?: string;
  secretRef?: string; // Server-side env/reference name only; never a raw secret
}

export interface ProviderAdapterConfig {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  auth: ProviderAuthConfig;
  timeoutMs?: number;
  discoveryPath?: string | null;
  chatPath?: string;
  customHeaders?: Record<string, string>;
  allowInsecureHttp?: boolean;
  allowedPrivateHosts?: string[];
  declaredFeatures?: {
    streaming?: boolean;
    tools?: boolean;
    structuredOutput?: boolean;
    vision?: boolean;
  };
  staticModels?: string[];
}

export interface ProviderAdapter {
  readonly id: string;
  readonly protocol: ProviderProtocol;
  discoverModels(
    resolveSecret: (ref?: string) => string | undefined,
    signal?: AbortSignal
  ): Promise<DiscoveredModel[]>;
  chat(
    request: NormalizedChatRequest,
    resolveSecret: (ref?: string) => string | undefined
  ): Promise<NormalizedChatResponse>;
  streamChat(
    request: NormalizedChatRequest,
    resolveSecret: (ref?: string) => string | undefined
  ): AsyncIterable<NormalizedStreamEvent>;
}
```

### 3.2 Concrete Adapters (`backend/src/services/gateway/adapters.ts`)
- **`GeminiNativeAdapter`**: Wraps Libre WebUI's existing `geminiProtocol.ts` and `providerRequest` (`redirect: 'error'`, SSRF-checked URLs, `AbortSignal`, timeout, response size cap). No `@google/genai` dependency.
- **`OpenAICompatibleAdapter`**: Reusable adapter supporting arbitrary OpenAI-compatible `/chat/completions` and `/models` servers (including chunked streaming tool calls, custom auth modes, and URL/header validation).
- **`createNvidiaAdapter(overrides?)`**: Factory returning a preconfigured `OpenAICompatibleAdapter` pointing to `https://integrate.api.nvidia.com/v1` with optional overrides for self-hosted NIM.
- **`createProviderAdapter(config)`**: Dispatches on `config.protocol`.

### 3.3 Normalized Request, Response & Stream Events
- **`NormalizedChatRequest`**: `providerId`, `model`, `messages` (`system | user | assistant | tool`, optional `images`, `toolCallId`, `toolCalls`), `temperature`, `topP`, `maxTokens`, `stream`, `tools` (`NormalizedToolDefinition[]`), `structuredOutputSchema`, `timeoutMs`, `signal`.
- **`NormalizedChatResponse`**: `id`, `providerId`, `model`, `content`, optional `reasoningContent`, `finishReason` (`stop | length | tool_calls | content_filter | unknown`), optional `toolCalls`, optional `usage` (`promptTokens`, `completionTokens`, `totalTokens`), `latencyMs`.
- **`NormalizedStreamEvent`**: Discriminated union of:
  - `{ type: 'text', delta: string }`
  - `{ type: 'reasoning', delta: string }`
  - `{ type: 'tool_call', call: NormalizedToolCall }`
  - `{ type: 'usage', usage: NormalizedUsage }`
  - `{ type: 'done', finishReason, usage? }`

---

## 4. Normalized Error Taxonomy & Retryability

Implemented by `classifyProviderError`, `GatewayProviderError`, `parseRetryAfterMs`, `isModelScopedQuotaMessage`, and `sanitizeErrorMessage` in `contract.ts`:

| Category | Trigger | `retryable` | `modelScoped` | Notes |
| --- | --- | --- | --- | --- |
| `cancelled` | `code === 'ERR_CANCELED'` | `false` | `false` | Caller abort; never retried |
| `timeout` | `code === 'ECONNABORTED'` | `true` | `true` | Triggers short model-scoped cooldown (10 s) |
| `network` | `code === 'ERR_NETWORK'` or transport failure | `true` | `false` | Provider/network-level transient error |
| `auth` | HTTP `401` / `403` | `false` | `false` | Invalid/unauthorized key; never retried |
| `quota` | HTTP `429` matching `quota \| billing \| insufficient_quota \| exceeded your current quota` | `!isQuota \|\| modelScoped` | `isModelScopedQuotaMessage()` | Model-scoped quota phrases (e.g. `per-model`, `limit: 0`, `quota exceeded for metric`) stay retryable on another model |
| `rate_limit` | HTTP `429` without quota/billing phrase | `true` | `false` | Honors `Retry-After` (delta seconds or HTTP date, clamped `[0, 3_600_000]` ms) |
| `unsupported_feature` | HTTP `404` / `405` / `501` | `false` | `true` | Capability/endpoint mismatch for that model |
| `invalid_request` | Other HTTP `4xx` | `false` | `false` | Malformed request; never retried |
| `server` | HTTP `5xx` | `true` | `status === 503 \|\| 504` | `503`/`504` apply model-scoped cooldown |
| `safety_blocked` | Typed in `ProviderErrorCategoryMap` | `false` | — | Reserved for upstream safety/policy refusal propagation |

**Critical Streaming Invariant:** Once **any partial output** has been delivered to the caller, automatic fallback/retry is **strictly forbidden** (`ExplainableRouter.canFallback(err, true) === false`).

---

## 5. Preserved Upstream Stage 0 Contracts

The existing Stage 0 workspace boundaries remain unchanged and are not modified in Stage 1:
- **Tool execution**: Upstream `toolGatewayService.ts`, `toolApprovalService.ts`, `@modelcontextprotocol/sdk`.
- **Attachments**: Upstream encrypted `DATA_DIR` storage with allowlisted MIME types and sanitized filenames.
- **Artifacts / Projects**: Upstream `routes/artifacts.ts` and `frontend/src/artifact-runtime/`.
- **Database & Auth**: Upstream SQLite (`better-sqlite3`), HttpOnly JWT session cookie, AES-256-GCM encryption (`ENCRYPTION_KEY`), Admin vs. User RBAC.
