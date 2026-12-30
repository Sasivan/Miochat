# Chat Engine & Provider Execution Bridge (Stage 2 Batch 1 — S2A Finalized)

**Baseline Foundation:** Libre WebUI `v0.47.0` (`686b7ee98f1830c1c61d3c714f832732411e38b5`, Apache-2.0)  
**Added Modules:**
- `backend/src/services/gateway/chatBridge.ts` (`GatewayChatBridge`)
- `backend/src/services/gateway/chatRouteAdapter.ts` (`resolveGatewayAdapterForPlugin`, `tryExecuteGatewayChat`, `stopGatewaySession`, `withGatewayRouteTurnLock`)  
**Wired Routes & Services (Minimal Surgical Hooks):**
- `backend/src/routes/chat.ts` (`POST /sessions/:sessionId/generate`, `POST /sessions/:sessionId/generate/stream`, `POST /sessions/:sessionId/generations/:assistantMessageId/cancel`)
- `backend/src/services/pluginService.ts` (`getGatewayPluginContext` — reuses upstream routing-auth-fingerprint credential binding & variable resolution)
- `backend/src/utils/pluginDefinitionTrust.ts` (added exact SHA-256 trust anchor for bundled `plugins/nvidia.json`)

**Design Rule:** Reuse Libre WebUI's existing `ChatSession` / `ChatMessage` contract, encrypted SQLite storage, authentication, frontend SSE event formats, and upstream fallback path. Zero new dependencies, zero frontend changes, zero parallel chat routes or databases.

---

## 1. Execution Flow & Provider Routing

1. **Auth & ownership**: Existing `authenticate` middleware and `chatService.getSession(sessionId, userId)` run before any turn executes (`401` unauthenticated, `404` missing/foreign session).
2. **Per-session atomic ordering (`withGatewayRouteTurnLock`)**: Inside `POST /sessions/:sessionId/generate/stream`, user message persistence → context retrieval → provider stream → assistant commit execute serially per `sessionId`, preventing concurrent requests from interleaving or replying to the wrong prompt.
3. **Credential & variable resolution**: `pluginService.getGatewayPluginContext(plugin, userId)` preserves upstream routing-auth-fingerprint checks, trusted connection-override policy, encrypted SQLite credential lookup, and plugin variables.
4. **Adapter selection (`resolveGatewayAdapterForPlugin`)**:
   - `plugin.id === 'gemini'` → `GeminiNativeAdapter` (native `generateContent` / `streamGenerateContent?alt=sse`, `x-goog-api-key`).
   - `plugin.id === 'nvidia'` → `createNvidiaAdapter(...)` (hosted or configured self-hosted HTTPS endpoint, `Authorization: Bearer`).
   - `plugin.api_mode === 'chat_completions'` (excluding OAuth/`chatgpt.com`) → `OpenAICompatibleAdapter` honoring configured `base_url`, `api_path`, and auth header/prefix.
   - **Fallback path**: Any other provider/protocol (Ollama, agent CLIs, decision models, Anthropic native, Responses API, Codex OAuth) returns `null` and executes the **unmodified upstream path**.
5. **External media consent**: `allowExternalMedia` defaults to `false`; base64 images attached to messages are **stripped** before calling external providers unless explicitly authorized.
6. **Persistence**: An `AsyncLocalStorage`-scoped `ConversationStore` commits only finalized assistant messages via existing `chatService.addMessage(...)` (with `assertPersistenceAllowed: () => throwIfChatGenerationCancelled(signal)`), preserving AES-256-GCM encryption, `providerMetadata`, `thinking`, `model`, `statistics`, RAG sources, and web-search sources.

---

## 2. SSE Event Compatibility (`POST /sessions/:sessionId/generate/stream`)

All frames flow through upstream `emitDurable(...)` (`durableEventGateway` + `writeChatSseFrame`):
- `text` delta → `{ type: 'chunk', content, done: false }`
- `reasoning` delta → `{ type: 'reasoning', content, done: false }`
- Manual capability mismatch (additive, non-breaking) → `{ type: 'warning', compatible: false, incompatibleCapabilities, warnings, done: false }` (also saved to `assistantMessage.providerMetadata.compatibilityWarnings`)
- `done` → **single** terminal `{ type: 'done', statistics? }` (duplicate `done` events suppressed)
- `error` → `{ type: 'error', error }` (sanitized; secrets redacted)
- `cancelled` → closes stream without committing a partial/corrupt assistant message

---

## 3. Cancellation, Rollback & Known Semantics

- `POST /sessions/:sessionId/generations/:assistantMessageId/cancel` calls `stopGatewaySession(sessionId)` alongside upstream `cancelChatGenerationByIdentity`. Client disconnect aborts `signal`, triggering `sharedBridge.stop(sessionId)` and releasing locks/controllers in `finally`.
- Fatal errors or cancellations **never** write a partial or corrupt assistant message. Consistent with upstream Libre WebUI UX, the user's submitted prompt message remains persisted so the user can retry or regenerate without retyping it.
- Edit (`PUT .../messages/:messageId`), regenerate (`POST .../truncate` + stream), and continue turns flow cleanly through the wired route.
- **Bundled NVIDIA trust anchor**: Added `nvidia: '7f12df082bab9da44a1805bf1369d7693cec6b2acd87c7d83b139daa626230eb'` to `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS` so `POST /api/plugins/activate/nvidia` succeeds (`200`) instead of failing with `404`.

---

## 4. Researched SDKs Not Added (₹0-First)
- `openai/openai-node` (Apache-2.0, `v7.82.1`): Not added.
- `googleapis/js-genai` (Apache-2.0, `v3.12.0`): Not added.

---

## 5. Verification Status
- Verified via real compiled HTTP backend with test-only outbound fetch mock preload (`scripts/test-s2a-route-integration.mjs`: **12/12 PASS**), unit suite (`scripts/test-s2a-chat-bridge.mjs`: **4/4 PASS**), and S2B upload/HTTP smoke tests (`4/4` + `9/9 PASS`).
- **Not live-tested**: No live Gemini, NVIDIA NIM, or OpenAI API calls were executed (all provider traffic mocked).
