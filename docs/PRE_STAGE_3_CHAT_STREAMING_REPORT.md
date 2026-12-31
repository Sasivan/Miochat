# Pre-Stage 3: Live Chat Streaming & Multimodal Repair Report

## Root Causes Repaired
1. **Infinite SSE reconnect loop** (`frontend/src/utils/api/chatEventStream.ts`):
   - Previously reset `failures = 0` on every non-terminal stream close, hanging the UI forever.
   - Now tracks `nonTerminalCloses` and fails explicitly after `MAX_NON_TERMINAL_CLOSES = 4` closes with no cursor advance.
2. **Malformed SSE frame crash** (`frontend/src/utils/api/chatEventStream.ts`):
   - Guarded `JSON.parse()` in `consumeSse()` and validates parsed payloads are non-null plain objects; malformed frames emit an explicit error event and terminate cleanly.
3. **Silent image attachment stripping** (`backend/src/services/gateway/chatBridge.ts` & `backend/src/routes/chat.ts`):
   - `chatBridge.ts` now emits an explicit `warning` event when images are attached while external media forwarding is disabled instead of silently dropping them.
   - `POST /api/chat/sessions/:sessionId/generate/stream` now accepts, filters, and stores `req.body.images` on the user message.
4. **Missing terminal state detection in `/events` heartbeat** (`backend/src/routes/chat.ts`):
   - Heartbeat now handles missing jobs (`!current` -> `error` + close) and `succeeded` jobs (emits `done` with `recoveredFromJobState: true` + close) in addition to `cancelled` and `dead_letter`.
5. **Structured progress events** (`backend/src/services/durableChatGenerationService.ts`):
   - Added non-fatal `chat.progress.v1` lifecycle frames (`queued`, `inspecting_attachments`, `selecting_model`, `executing`) separated from assistant text deltas.
6. **Stuck empty assistant placeholder on error** (`frontend/src/hooks/useChat.ts` & `frontend/src/pages/ChatPage.tsx`):
   - Error handler now clears `streamingMessageId`, `streamingContentRef.current`, populates the empty assistant message with a readable error string, and shows `ChatProgressStatus` with a **Retry** trigger.
7. **Flaky BroadcastChannel test** (`frontend/src/utils/sessionTransport.test.ts` — `ORCA-TEST-001`):
   - Replaced fixed `setTimeout(20)`/`5ms` sleeps with bounded condition polling (`waitForCondition`) and event-loop flush helpers.

## Verification Status
- `frontend/src/utils/sessionTransport.test.ts` (27 tests) + `pluginProviderCatalog.test.ts` (1 test): **28 / 28 PASS**.
- Live browser end-to-end streaming test with real Ollama/cloud model: **NOT RUN** in sandbox (no external LLM configured; ₹0 constraint).


## Defect Resolution Update (`ORCA-P3-003`, `ORCA-P3-005`)
- `ChatInput.tsx` adds a compact execution mode selector (`Chat` / `Decision` / `Fusion`, defaulting to `Chat`).
- `ChatInput.tsx` adds an explicit `external-media-consent` checkbox (default unchecked) when images are attached for external providers; submission is blocked with an explicit error if consent is missing instead of silently dropping attachments.
- `allowExternalMedia` is forwarded cleanly through `ChatPage.tsx`, `useChat.ts`, `chatEventStream.ts`, WebSocket `chat_stream`, and `routes/fusion.ts`.
- `ChatProgressStatus.tsx` adds an inline Stop button for active supervisor executions and displays `Untrusted flagged` badges when worker output triggers injection detection.
