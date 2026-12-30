# Google AI Studio / Cloud Run External HTTP 403 Report

**Date:** 2026-12-30  
**Applet ID:** `a7287c4a-ebc6-43b9-a978-1b180f384bd7`  
**Owner Account (context):** `akanshaagnihotri09875@gmail.com`  
**Development App URL:** `https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app`  
**Shared App URL:** `https://ais-pre-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app`

> **Scope constraint respected:** No IAM changes, no `allUsers` grants, no authentication bypass, no publishing, no public endpoints, and **no Libre WebUI code changes** were made.

---

## 1. Exact Cloud Run Service & Host Project

Read directly from container environment variables and read-only GCE metadata:

| Field | Value |
|---|---|
| **Host GCP Project ID** | `ais-asia-southeast1-ff8763b816` *(Google AI Studio–managed runtime project, not a user-owned GCP project)* |
| **GCP Project Number** | `1040841962799` |
| **Region / Zone** | `asia-southeast1` (`projects/1040841962799/zones/asia-southeast1-1`) |
| **Cloud Run Service (`K_SERVICE`)** | `ais-dev-nzrziibfpoa7pjsce2tgsu` |
| **Cloud Run Configuration (`K_CONFIGURATION`)** | `ais-dev-nzrziibfpoa7pjsce2tgsu` |
| **Cloud Run Revision (`K_REVISION`)** | `ais-dev-nzrziibfpoa7pjsce2tgsu-00001-w74` |
| **Applet ID (`APPLET_ID`)** | `a7287c4a-ebc6-43b9-a978-1b180f384bd7` |
| **`gcloud` CLI in container** | Not installed |

**Access-policy inspection limitation:** Because `ais-asia-southeast1-ff8763b816` is Google AI Studio's platform-managed host project and `gcloud` is not installed, Cloud Run ingress rules and IAM invoker bindings (`roles/run.invoker`) cannot be read directly from inside the container. They are controlled by Google AI Studio, not by this repository or user IAM commands.

---

## 2. Responsible Layer & Proof: Not Cloud Run IAM, Not Libre WebUI

### Observed Live HTTP Evidence

| Request | Response | Responsible Layer |
|---|---|---|
| `GET https://ais-dev-.../` (no cookie) | `HTTP/2 302` → `/__cookie_check.html?return_url=...`, sets `__SECURE-aistudio_auth_flow_may_set_cookies=true; SameSite=None; Partitioned` | Container platform `nginx`/Lua auth layer |
| `GET https://ais-dev-.../api/health` (no cookie) | `HTTP/2 302` → `/__cookie_check.html?return_url=.../api/health` | Container platform `nginx`/Lua auth layer |
| `GET https://ais-dev-.../` (with cookie-check cookie) | `HTTP/2 302` → `https://aistudio.google.com/applet-auth-bridge?applet_id=a7287c4a-ebc6-43b9-a978-1b180f384bd7&return_url=...` | Container platform `nginx`/Lua auth layer |
| `GET https://aistudio.google.com/applet-auth-bridge?...` | `HTTP/2 302` → `https://accounts.google.com/ServiceLogin?...` (`server: ESF`, `x-frame-options: DENY`) | Google AI Studio / Google Account frontend (`ESF`) |
| `GET https://ais-pre-.../` (Shared URL) | `HTTP/2 404` (`content-length: 0`, `server: Google Frontend`) | Google Frontend (no published snapshot exists; deployment paused) |
| `GET http://127.0.0.1:8080/api/health` (inside container) | `HTTP/1.1 200 OK` (`{"success":true,"status":"alive","version":"0.47.0"}`) | Libre WebUI backend |

### Cloud Run IAM `403` vs. Google AI Studio Applet Auth `403`

| Characteristic | Cloud Run IAM `403` | Google AI Studio / Account `403` *(this case)* |
|---|---|---|
| Reaches container `nginx`? | No — rejected before container at Google Frontend | **Yes** — unauthenticated `curl` receives `302` from container `nginx` with `__SECURE-aistudio_auth_flow_may_set_cookies` |
| Redirects to `applet-auth-bridge`? | No | **Yes** — redirects to `https://aistudio.google.com/applet-auth-bridge?applet_id=a7287c4a-ebc6-43b9-a978-1b180f384bd7&return_url=...` |
| Error page text | `Error: Forbidden — Your client does not have permission to get URL / from this server.` | **`"Sorry, but you do not have access to this page."`** (Google Account / AI Studio access denial) |

**Conclusion:** The `ais-dev-nzrziibfpoa7pjsce2tgsu` URL is an **internal Google AI Studio development endpoint** protected by **Google AI Studio's applet-auth-bridge session layer**, not a publicly accessible standalone deployment and not a Libre WebUI error.

---

## 3. Why the Standalone Browser Tab Got `"Sorry, but you do not have access to this page."`

From the verified evidence above, the `403` occurs at Google's `aistudio.google.com/applet-auth-bridge` / Google Account layer because of one of these platform/account conditions (none controllable from Libre WebUI code):

1. **Multi-account mismatch in the browser (most common):** The browser has multiple Google accounts signed in, and the standalone tab selected a different active Google account (e.g., default account `/u/0`) than the account that owns/can access applet `a7287c4a-ebc6-43b9-a978-1b180f384bd7` (`akanshaagnihotri09875@gmail.com`).
2. **Missing/unrecognized applet session for direct `ais-dev-*` navigation:** `ais-dev-*` development endpoints require an active AI Studio applet session issued via `applet-auth-bridge` specifically for an authorized account; direct access outside the owning Google session or Workspace policy can be rejected with Google's native `403`.
3. **Current account access check limitation:** This container has no authorized Google Identity / AI Studio Admin API token to verify whether `akanshaagnihotri09875@gmail.com` or another account is currently selected in your browser or whether Workspace/org policy restricts `run.app` / AI Studio applet auth.

---

## 4. What You Must Check / Authorize (No Action Taken Automatically)

- **Cannot be fixed in repository code or via IAM edits in this container:** `ais-asia-southeast1-ff8763b816` is Google-managed. Do **not** try to grant `allUsers` or disable authentication.
- **To check your Google account access for the hosted dev URL:**
  1. Open a **fresh browser profile** (or Incognito window) signed into **only** `akanshaagnihotri09875@gmail.com` (the account that owns this AI Studio Build project).
  2. Visit `https://aistudio.google.com` and open this applet there, confirming that profile can view it.
  3. If opening `https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app` still returns `"Sorry, but you do not have access to this page."` even in a single-account session signed into `akanshaagnihotri09875@gmail.com`, that is a **Google AI Studio platform/account restriction** on the `ais-dev-*` endpoint (or Workspace admin policy) that only Google AI Studio / your Google account admin can change.
- **Optional (only if you later decide to unpause deployment):** Publishing/sharing from AI Studio's own UI is what populates the separate `ais-pre-*` endpoint (currently `404`). Deployment remains paused per your instruction.

---

## 5. Supported Ways to Run & Manually Test Libre WebUI Outside the Embedded Preview

1. **Recommended — Local Windows 11 Setup (no Google `ais-dev-*` gate, no cross-site cookie or artifact iframe restrictions, full Ollama & persistence support):**
   - **Development mode:** `npm install` then `npm run dev` → `http://127.0.0.1:5173` (backend on `127.0.0.1:3001`).
   - **Production mode:** Follow **Option C** in [`docs/FINAL_UI_ACCEPTANCE_GUIDE.md`](./FINAL_UI_ACCEPTANCE_GUIDE.md) → `http://127.0.0.1:8080`.
2. **Hosted Dev URL (only if your single-account owner session is permitted by AI Studio):**
   - Open `https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app` in a single-account browser profile signed into `akanshaagnihotri09875@gmail.com`.
   - Note that Libre WebUI's `SameSite=Strict` cookies and strict artifact sandbox `frame-ancestors` remain active intentionally even after Google auth succeeds.
