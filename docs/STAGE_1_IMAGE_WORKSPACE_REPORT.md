# Stage 1 — Image Workspace Report

**Canonical Route:** `/gallery` (no duplicate `/images` route was added)

## Root Cause Identified

Previously, `GalleryPage.tsx` read `preferences.imageGenSettings?.enabled === true` and silently disabled the **Generate** button when `false` (the default state). Users saw an unusable button with no explanation, no link to Settings → Image Generation, no distinction between Image Generation and Image Understanding (vision chat), and no mention of the already-bundled local ComfyUI option.

## Restoration Completed

1. **Explicit Segmented Tabs in `/gallery` (`GalleryPage.tsx`):**
   - **Generate** — Displays either the ready state + Generate trigger (when `imageGenSettings.enabled === true` AND at least one image provider is returned by `imageGenApi.getPlugins()`), or an honest setup diagnostic banner explaining the exact blocker.
   - **Understand** — Lists detected vision-capable chat models via `filterVisionCapableModels()` and opens a new chat directly with the chosen model so users can attach images in the composer. Shows an honest empty state linking to Model Settings and `/models` when none are detected.
   - **Edit** — Surfaces image gallery items connected to the existing `ImageEditPanel`.
   - **History** — Preserves the existing `MediaGallery` with `All / Image / Video / Audio` filters.
2. **Optional Local ComfyUI Setup Guidance (₹0, self-hosted, GPL-3.0):**
   - References the existing bundled plugin manifest `/plugins/comfyui.json` targeting `http://localhost:8189/prompt` with no API key required.
   - Links to official documentation (`https://docs.comfy.org/`).
   - Never auto-installs or enables ComfyUI, and never sends outbound requests automatically.
3. **Settings Enhancement (`SettingsImageGenerationTab.tsx`):**
   - When `models.length === 0`, shows the same optional ComfyUI local setup instructions alongside a clear note distinguishing Image Generation from Image Understanding.
4. **Backend & Existing Panels Preserved:**
   - `/api/image-gen/*` routes, `ImageGenerationPanel`, `ImageEditPanel`, `MediaGenerationPanel`, and `MediaGallery` remain intact.

## Verification Notes

- Verified via `npm run type-check --workspace=frontend`, `npm run lint:frontend`, `npm run test:unit --workspace=frontend`, and `npm run build`.
- `filterVisionCapableModels` unit test verifies exclusion of unavailable, persona, decision, and image-generation-only models.
- Live visual inspection of `/gallery` tabs is pending ORCA Windows verification.
