# Recovery Batch R1 Report — Restoration of Eight Zero-Byte Backend Files

**Date:** 2026-12-29  
**Authorization:** R1 only (exact pinned upstream restore; zero Stage 1B–3 route wiring)  
**Workspace:** `/app/applet/workspace/libreai-workspace`  
**Pinned Commit:** `686b7ee98f1830c1c61d3c714f832732411e38b5` (`v0.47.0`, Apache-2.0, detached `HEAD`)  
**Pre-R1 Recovery Checkpoint:** `git stash create "r1-pre-restore-checkpoint"` → **`0435c49214eb517a552ec5ac369ee90804cbd2df`** *(non-HEAD-moving object; preserves pre-restore working-tree state)*  
**Stop Gate Status:** **R1 Complete — STOPPED before R2, R3, R4, R5, Stage 5, and Stage 6.**

---

## 1. Pre-Recovery Inspection & Git History Check

- `git rev-parse HEAD` → `686b7ee98f1830c1c61d3c714f832732411e38b5` (`* (no branch)`, tag `v0.47.0`).
- `git reflog -n 10` → only `686b7ee HEAD@{0}: clone: from https://github.com/libre-webui/libre-webui`.
- `git stash list` → empty.
- `git fsck --unreachable --no-progress` → empty.
- **Finding:** No Git-history copy of prior Stage 1–3 edits to these eight files survives in the repository. All eight files were restored verbatim from the exact pinned commit `686b7ee98f1830c1c61d3c714f832732411e38b5` using `git checkout 686b7ee98f1830c1c61d3c714f832732411e38b5 -- <paths>`.

---

## 2. Original (Zero-Byte) vs. Recovered File Sizes, Metadata & Hashes

All eight pre-R1 files had identical metadata: `bytes=0`, `mode=644`, `mtime=2026-12-29 09:59:57 UTC`, empty SHA-256 `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`.

| File | Pre-R1 Size / SHA-256 | Pinned Upstream Blob SHA | Recovered Size / Lines | Recovered File SHA-256 |
| :--- | :--- | :--- | :--- | :--- |
| `backend/src/index.ts` | `0 B` / `e3b0c442…b855` | `3350a71d0eaf94c5da509c4f456bd93908511b9f` | `36,259 B` / `1,017` lines | `8aa48502adacc9d8b8eb433c27d131345527c51caa2afc86c8d4a13c3838c785` |
| `backend/src/routes/chat.ts` | `0 B` / `e3b0c442…b855` | `1a407751dfac04a832cb30f4147ff8bdda9c29c6` | `71,340 B` / `2,324` lines | `bf460c95e24e7a7cf8d7a28bffb655860b984f301146b6d185a88867f556c2a4` |
| `backend/src/routes/decisions.ts` | `0 B` / `e3b0c442…b855` | `8e6bff182977749a12fb0664206501ff84a7bc8e` | `5,959 B` / `192` lines | `fba97e532a98e87f86fb7eb82cf5546c338b7e7eb32b7dba025a22e1028d47f3` |
| `backend/src/routes/documents.ts` | `0 B` / `e3b0c442…b855` | `663647e776af1f9472aae907b2449a40e7aa60e0` | `18,878 B` / `633` lines | `19c37306defbd6c76c16ca71470c32c166a2f3043e0cb4d9dc734c89b71ebd5d` |
| `backend/src/routes/evaluations.ts` | `0 B` / `e3b0c442…b855` | `b88f8e91fbe0be3af2d9cb2a2c45eec292a11817` | `12,021 B` / `412` lines | `8477c90e33b17d5530624f9debaded410fbc6ce3fcf0dc9f8d938391d28de8bc` |
| `backend/src/services/pluginService.ts` | `0 B` / `e3b0c442…b855` | `63daaf5ee71271ff494173564a679688e0f3c23f` | `113,797 B` / `3,480` lines | `4a96ad0b6c44b49d24868f7644855dfe354a9f792fda7bb6e29b9c9e4666e68c` |
| `backend/src/services/pluginCapabilityRegistryService.ts` | `0 B` / `e3b0c442…b855` | `b064c46fd9131849c36698e8537c8077daec71b1` | `3,656 B` / `113` lines | `3d3810a2ca1b03a19007eeb6888043005629037982399e97e646edea4aed2f9e` |
| `backend/src/utils/pluginDefinitionTrust.ts` | `0 B` / `e3b0c442…b855` | `12110d8d89cdb49d0cf570a21d430b3613af7f0e` | `9,569 B` / `263` lines | `6fbb38b882d3bc4b4ddb038083c13b3478fe1045f183ab278e38bb74683ea137` |

- **Differences from pinned upstream (`git diff 686b7ee98f1830c1c61d3c714f832732411e38b5 -- <8 files>`):** **empty** (bit-for-bit identical to `v0.47.0`).

---

## 3. Preserved Assets Verification (Unchanged Before & After R1)

| Path | SHA-256 (Identical Pre- & Post-R1) |
| :--- | :--- |
| `backend/src/routes/fusion.ts` | `f79a9ffcabf235302fe117bacc5fce8a5e7db387959f7141bed5b36967f83c2d` |
| `backend/src/services/gateway/*.ts` (combined digest) | `4335ab06c3e83ed3d291ae5bc261982426826f06541f84c4e8e900205b8eaa9d` |
| `plugins/nvidia.json` | `2abfdd0cf35790325b4df41089369215b3af28b553c528501efb863decbdf883` |
| `frontend/package.json` | `c9fc069d6b7a6802c8b828aee0bf7362c8173219206d453fc14c58fcf1985932` |
| `package-lock.json` | `999be71b48b39f0d9aa0f59c91cbc342f6b50721d638aaf5ef96141d69a2acb1` |
| `backend/src/routes/artifacts.ts` | `94d5e929f8c074a8b6f265e957843455fdd9ce281869eb839ba85a9fb9887259` |

No edits were made to `gateway/`, `routes/fusion.ts`, frontend source, S4A/S4B/S4C implementations, Compose files, provider manifests, package manifests, or lockfiles. Zero dependencies were added.

---

## 4. Recovered vs. Unrecovered Project-Specific Changes

- **Recovered (upstream `v0.47.0` baseline):** All 8 truncated files now match pinned commit `686b7ee98f1830c1c61d3c714f832732411e38b5` exactly, unblocking backend compilation and runtime verification.
- **Unrecovered (intentionally deferred to R2/R3 — no Git history copy exists):**
  - `S1B`: `nvidia` entry in `backend/src/utils/pluginDefinitionTrust.ts` (`BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS`).
  - `S2A`: `GatewayChatBridge` / `chatRouteAdapter` wiring in `backend/src/routes/chat.ts` and `getGatewayPluginContext` in `backend/src/services/pluginService.ts`.
  - `S2B`: `uploadGuard` (`413`/`415`/ownership `404`/`getSafePreviewHeaders`) wiring in `backend/src/routes/documents.ts`.
  - `S2C` / `S2D`: 5 additive `/api/documents/processing/*` routes in `backend/src/routes/documents.ts`.
  - `S3A`: `getModelCapabilityRecords` / `getModelCapabilityRecord` bridge in `backend/src/services/pluginCapabilityRegistryService.ts`.
  - `S3B`: `/api/decisions/{capabilities,route,route/fallback}` routes in `backend/src/routes/decisions.ts`.
  - `S3C`: `/api/evaluations/harness/*` routes in `backend/src/routes/evaluations.ts`.
  - `S3D`: 2-line `/api/fusion` router mount in `backend/src/index.ts`.

---

## 5. Trust Anchor Protection (`plugins/nvidia.json`)

Read-only verification against the **freshly rebuilt** `backend/dist/utils/pluginDefinitionTrust.js`:

- Raw file SHA-256: `2abfdd0cf35790325b4df41089369215b3af28b553c528501efb863decbdf883`
- `getPluginDefinitionFingerprint(nvidia.json)`: `fcafa680d983d4d23adb95dc8e897b5cb73ad308cbe11b1e1113a8f26cc789df`
- `matchesBundledPluginTrustAnchor(nvidia.json)`: **`false`**
- `STAGE_2_REPORT.md` documented anchor: `7f12df082bab9da44a1805bf1369d7693cec6b2acd87c7d83b139daa626230eb`

**Action taken:** None. Neither `plugins/nvidia.json` nor `BUNDLED_PLUGIN_DEFINITION_FINGERPRINTS` was modified or regenerated. The mismatch remains documented as an open blocker for Batch R2.

---

## 6. Fresh Build, Type-Check, Lint & Unit Verification

*(All backend runtime checks ran against a freshly wiped and rebuilt `backend/dist/` — `backend/dist/index.js`: `37,735 B`, `mtime=2026-12-29 10:07:39 UTC`.)*

| Command | Exit Code | Result |
| :--- | :---: | :--- |
| `npm --prefix workspace/libreai-workspace/backend run type-check` | `0` | **PASS** (`tsc --noEmit`) |
| `npm --prefix workspace/libreai-workspace/backend run build` | `0` | **PASS** (deleted `dist/` then `tsc`) |
| `npm --prefix workspace/libreai-workspace/backend run lint:strict` | `0` | **PASS** (`eslint src/ --ext .ts,.js --max-warnings 0`, `0` errors / `0` warnings) |
| `node --test workspace/libreai-workspace/scripts/test-s4b-work-isolation.mjs` | `0` | **12/12 PASS** (`645.66 ms`, fresh `backend/dist/`) |
| `TSX_TSCONFIG_PATH=/app/applet/workspace/libreai-workspace/frontend/tsconfig.json node --import tsx --test .../artifact{Editor,Html,Parser,Security}.test.ts` | `0` | **22/22 PASS** (`5218.84 ms`) |
| Stage 1–2 unit scripts (`s1a-gemini-adapter`, `s1a-gemini`, `s1bc-providers`, `s1de-intelligence`, `s2a-chat-bridge`, `s2b-uploads`, `s2c-corrective`) | `0` (all 7) | **34/34 PASS** (`6/6`, `6/6`, `5/5`, `3/3`, `4/4`, `4/4`, `6/6`) |

---

## 7. Git Diff Summary & Remaining Blockers

`git -C workspace/libreai-workspace diff --stat` returned to the exact pre-truncation baseline: **`27 files changed, 749 insertions(+), 175 deletions(-)`** (zero diff on the 8 restored files; all S4A/S4B/S4C and Compose hardening diffs preserved).

Remaining blockers before full Stage 1–3 restoration:
1. **R2 pending (not authorized):** Re-apply Stage 1B–2 route/service glue (`chat.ts`, `pluginService.ts`, `documents.ts`, `pluginDefinitionTrust.ts`) and resolve the reviewed `plugins/nvidia.json` trust anchor (`fcafa680…` vs `7f12df08…`).
2. **R3 pending (not authorized):** Re-apply Stage 3 route/service glue (`pluginCapabilityRegistryService.ts`, `decisions.ts`, `evaluations.ts`, and `/api/fusion` mount in `index.ts`).
3. **Optional R4/R5 and Stage 5/6:** Not started.

**STOP — R1 complete. Awaiting independent review and explicit authorization before starting R2 or any other batch.**
