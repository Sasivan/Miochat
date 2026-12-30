# Model Capability Registry & Discovery (Stage 1 — S1D)

**Implementation:** `backend/src/services/gateway/capabilityRegistry.ts` (Apache-2.0, zero new dependencies)  
**Design Principle:** *Never infer model capabilities from model names.* Every capability flag carries an explicit evidence level, and exact upstream model IDs are preserved verbatim.

---

## 1. Deterministic Identity & Deduplication

- Canonical key: `makeModelKey(providerId, modelId)` → `` `${providerId.trim()}:${modelId}` ``.
- The remote `modelId` is never slugified, stripped, or normalized (e.g., `meta/llama-3.3-70b-instruct` and `gemini-2.5-flash` stay verbatim).
- Repeated discovery results containing duplicate `(providerId, modelId)` pairs are deduplicated in memory before updating registry entries.

---

## 2. Capability Dimensions & Evidence Hierarchy

### 2.1 Tracked Capabilities (`ALL_CAPABILITIES`)
`text`, `vision`, `audio_in`, `audio_out`, `video_in`, `tools`, `structured_output`, `streaming`, `reasoning`, `coding`

### 2.2 Evidence Precedence (`EVIDENCE_RANK`)
Each capability stores `{ supported: boolean | null, evidence: CapabilityEvidence }`:

| Evidence | Rank | Meaning |
| --- | --- | --- |
| `unknown` | `0` | No reliable declaration or measurement yet (`supported: null`). Default for all newly registered models. |
| `provider_declared` | `1` | Returned directly by the provider API (e.g. `generateContent` support in Gemini `/models`) or explicit plugin config. |
| `unsupported` | `2` | Confirmed unsupported via probe/error or explicit contract exclusion. |
| `verified` | `3` | Confirmed via passing deterministic test or evaluation harness. |

**Monotonic Merge Rule:** Merging manual config or a new discovery pass **never** downgrades an existing flag to a lower `EVIDENCE_RANK` (e.g., `provider_declared` cannot overwrite `verified` or `unsupported`).

---

## 3. Non-Destructive Discovery Semantics

- **`registerManualModel(...)`**: Adds or merges an explicitly configured model without wiping existing `verified`/`unsupported` flags or prior discovery metadata.
- **`applyDiscoverySuccess(providerId, discovered, timestamp)`**:
  - Deduplicates by `${providerId}:${modelId}`.
  - Merges `contextWindow`, `maxOutputTokens`, `displayName`, and capability flags using `EVIDENCE_RANK`.
  - Sets `availability: 'available'`, `source: 'provider_api'`, `lastDiscoveredAt`, and clears `lastDiscoveryError`.
- **`applyDiscoveryFailure(providerId, error)`**:
  - Preserves all previously discovered/configured model entries intact (never wipes the catalog on a transient `429`, `5xx`, or network blip).
  - Records `lastDiscoveryError` (sanitized) and avoids destructive deletion.
- **Snapshot Export / Import**: Supports serializing and restoring registry state without coupling Stage 1 to a new database schema or external store.

---

## 4. Integration Rules for Consumers

- `supportsAll(entry, requiredCapabilities)` returns `true` **only** when every required capability has `supported === true` **and** `evidence` is `'verified'` or `'provider_declared'`.
- Capabilities with `evidence: 'unknown'` or `'unsupported'` are treated as ineligible for automatic routing or benchmark execution.
- Because `plugins/nvidia.json` does not declare unverified `vision` or `tools` flags, those remain `unknown` until confirmed via API metadata or explicit verification.
