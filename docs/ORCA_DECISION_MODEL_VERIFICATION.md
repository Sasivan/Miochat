# ORCA Decision Model Verification (Pre-Stage 3)

**Commit:** `cb9e67abf9dbcd0b2a35ca59d9dec09c841fd7d6`  
**Live Server:** `http://localhost:9990`

- `✓ PASS` — **Persistent supervisor roles & backups (`ORCA-P3-001`):** `test-orca-p3-defects.mjs` verifies roles, ordered backups, fallback history, and executions survive backend restart + PostgreSQL migration 32 registered.
- `✓ PASS` — **Role & backup UI (`ORCA-P3-002`):** Live `/models` → **Model Roles (`12`)** tab verified in Chromium (`rolesTabVisible: true`, `hasSupervisorSection: true`, `hasWorkerSection: true`, `hasBackupControls: true`).
- `✓ PASS` — **Chat UI Decision wiring (`ORCA-P3-003`):** `ChatPage.tsx` calls `executeDecisionSupervisor`; composer displays `Chat` / Decision / Fusion controls (`P3-04-chat-desktop.png`).
- `✓ PASS` — **Production authorized invoker (`ORCA-P3-004`):** `backend/src/routes/fusion.ts:622,743` wires `createAuthorizedSupervisorInvoker(userId)` by default (fails closed on disabled/missing credentials).
- `✓ PASS` — **Supervisor checkpoint & bounded failover:** `test-pre-stage3-supervisor-failover-chat.mjs` verifies primary → backup supervisor failover preserving checkpoint & bounding correction loops.
- `✓ PASS` — **`ORCA-S2-001` (`cost-aware` `substituted`):** Live `POST /api/fusion/route` returned `selectedKey: "nvidia:moonshotai/kimi-k3.1-pro"`, **`substituted: true`**.
- `⊘ BLOCKED` — **Live paid Gemini / NVIDIA Decision inference:** Not executed (free-tier quota / spend not authorized).
