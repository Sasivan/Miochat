# Stage 1 — GitHub Handoff & ORCA Verification Instructions

## Git Sandbox Notice

Inside this build container (`/app/applet`), there is **no `.git` directory**:

```text
$ ls -la .git
ls: cannot access '.git': No such file or directory
```

Therefore, no commit was created, no commit SHA is fabricated, and no `git push` was executed from this environment.

- **Baseline commit provided by user:** `a0977ef0487d9672a63d293015392aed68423e1e`
- **Target local workspace:** `C:\sasivan\Miochat`
- **Stage boundary:** STOP after Stage 1. Do **not** begin Stage 2 or Stage 3 until manual acceptance and explicit approval.

## Step 1 — Commit & Push from Windows (`C:\sasivan\Miochat`)

After syncing the Stage 1 files into `C:\sasivan\Miochat`, run in PowerShell:

```powershell
cd C:\sasivan\Miochat
git status
git add frontend/package.json frontend/src scripts/global-capability-contracts.json docs/46-GLOBAL_CAPABILITY_CONTRACTS.md docs/STAGE_1_*.md
git commit -m "feat(ui): complete stage 1 workspace, navigation, models hub, and image workspace overhaul"
git push origin HEAD
git rev-parse HEAD
```

Record the exact output of `git rev-parse HEAD` and share it with ORCA.

## Step 2 — Independent ORCA Verification Commands (Windows 11)

ORCA must NOT modify application code. Run from `C:\sasivan\Miochat` at the exact pushed commit SHA:

```powershell
git fetch --all
git checkout <EXACT_PUSHED_SHA>
npm run format:check
npm run lint:frontend
npm run type-check --workspace=frontend
npm run type-check --workspace=backend
npm run test:unit --workspace=frontend
node --test scripts/test-capability-contracts.mjs scripts/test-global-capability-contracts.mjs
npm run build
```

Then capture the live screenshots listed in `docs/STAGE_1_SCREENSHOT_INDEX.md` against the running app (`1440×900`, `1280×800`, `768×1024`, `390×844`, `375×812`, light/dark, and RTL).
