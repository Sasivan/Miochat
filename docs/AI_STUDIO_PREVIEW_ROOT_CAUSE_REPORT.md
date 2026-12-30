# Google AI Studio Build Preview — Root Cause Report

**Date:** 2026-12-30  
**App:** Libre WebUI `v0.47.0`  
**Applet ID:** `a7287c4a-ebc6-43b9-a978-1b180f384bd7`  
**Development App URL:** `https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app`  
**Shared App URL:** `https://ais-pre-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app` (`HTTP/2 404` — no published snapshot; deployment remains paused)

---

## 1. Executive Summary

- **Is the `302` to `/__cookie_check.html?return_url=...` caused by Libre WebUI?** **No.** It is 100% owned and emitted by the **Google AI Studio platform reverse proxy (`nginx`/Lua auth layer + Google Frontend)**. Libre WebUI contains no `/__cookie_check.html`, `/_aistudio-iframe.js`, or `applet-auth-bridge` code.
- **Were there real application-side bugs blocking the preview previously?** **Yes (all 3 fixed earlier without weakening production security):**
  1. The backend on `127.0.0.1:3000` returned `404` on `/` in `NODE_ENV=development` (when `SERVE_FRONTEND` was unset), so `nginx` (`0.0.0.0:8080` → `127.0.0.1:3000`) served `404` for the app.
  2. Express emitted `X-Frame-Options: DENY` and `Content-Security-Policy: ... frame-ancestors 'self'`, conflicting with the proxy's `CSP_HEADER_VALUE` allowlist (browsers enforce the strictest intersection of multiple CSP headers, blocking `https://aistudio.google.com`).
  3. `frontend/vite.config.ts` defaulted its `/api` and `/ws` proxy target to `http://localhost:3001` instead of `DEFAULT_APP_PORT` (`3000`), returning `503` on `http://127.0.0.1:5173/api/health`.
- **Current status:** Inside the container, `http://127.0.0.1:8080/` and `http://127.0.0.1:3000/` serve `200 OK` with the Libre WebUI setup screen, JS/CSS bundles (`200 OK`), `/api/health` (`200 OK`), and `/_aistudio-iframe.js` (`200 OK`). **External visual acceptance inside the authenticated `https://aistudio.google.com` Preview panel remains UNVERIFIED** because this environment cannot access the user's authenticated Google account session or outer Studio UI frame.

---

## 2. Environment & Process Architecture (Confirmed Live)

| Layer | Process / Bind Address | Role |
|---|---|---|
| Google Frontend | `https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app` | TLS termination, platform routing |
| Platform `nginx` | `0.0.0.0:8080` (`NGINX_PORT=8080`, `PORT=8080`) | Auth/cookie-check gate, appends `frame-ancestors` CSP header, injects `<script src="/_aistudio-iframe.js?v=b4dec409"></script>`, proxies to `DEFAULT_APP_PORT=3000` |
| Libre WebUI Backend | `127.0.0.1:3000` (`node --watch --import tsx src/main.ts`) | Serves `/api/*`, `/health`, and (now in preview container) built `frontend/dist` |
| Vite Dev Server | `127.0.0.1:5173` (`vite`) | Local HMR dev server (not routed by `nginx :8080`; proxies `/api` & `/ws` to `127.0.0.1:3000`) |

Relevant container environment variables:
- `APP_URL=https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app`
- `NG_ALLOWED_HOSTS=ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app`
- `DEFAULT_APP_PORT=3000`, `NGINX_PORT=8080`, `PORT=8080`, `NODE_ENV=development`
- `TRUST_PROXY` is unset; `SERVE_FRONTEND` is unset; `CORS_ORIGIN` / `BASE_URL` are unset.

---

## 3. Exact `302` `/__cookie_check.html` Redirect Chain (Responsible Layer: Google AI Studio Platform)

Tracing `https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app/` with headless Chromium and `curl` produced this exact sequence:

1. `GET https://ais-dev-.../` → **`302`**  
   - Sets `__SECURE-aistudio_auth_flow_may_set_cookies=true; Path=/; Secure; SameSite=None; Domain=ais-dev-...; Partitioned; Max-Age=60`
   - `Location: /__cookie_check.html?return_url=https%3A%2F%2Fais-dev-...%2F`
   - `Content-Security-Policy: frame-ancestors 'self' https://aistudio.google.com https://makersuite.google.com ...;`
2. `GET https://ais-dev-.../__cookie_check.html?return_url=...` → **`200 OK`**  
   - Platform static HTML page (`Title: Cookie check`) whose JavaScript verifies `document.cookie` works (or shows a Storage Access API recovery UI using `document.requestStorageAccess()` when third-party cookies are blocked in an iframe), then redirects back to `return_url`.
3. `GET https://ais-dev-.../` (with `__SECURE-aistudio_auth_flow_may_set_cookies=true`) → **`302`**  
   - `Location: https://aistudio.google.com/applet-auth-bridge?applet_id=a7287c4a-ebc6-43b9-a978-1b180f384bd7&return_url=https%3A%2F%2Fais-dev-...%2F`
4. `GET https://aistudio.google.com/applet-auth-bridge?...` → **`302`** → `https://accounts.google.com/ServiceLogin?...`
5. `GET https://accounts.google.com/ServiceLogin?...` → **`302`** → `https://accounts.google.com/v3/signin/identifier?...`
6. `GET https://accounts.google.com/v3/signin/identifier?...` → **`200 OK`** (`Sign in - Google Accounts`)

**Proof that the platform owns it:**
- Sending `Host: ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app` directly to local `http://127.0.0.1:8080/` triggers the exact same `302` → `/__cookie_check.html` response before traffic ever reaches Node.js on `:3000`.
- `diff -u` between `http://127.0.0.1:3000/` and `http://127.0.0.1:8080/` confirms `nginx` injects `<script src="/_aistudio-iframe.js?v=b4dec409"></script>` into `</head>`.
- Shared App URL (`https://ais-pre-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app/`) returns `HTTP/2 404` directly from `Google Frontend` (no published deployment).

---

## 4. App-Side Fixes Already Applied & Files Changed

No additional code changes were made in this diagnostic pass because all app-side serving and framing blockers were already resolved cleanly:

- **`backend/src/index.ts`** (applied earlier, verified live):
  - Added strict `parseExplicitPreviewFrameAncestors()` helper active **only** when `process.env.NODE_ENV !== 'production'` and `process.env.CSP_HEADER_VALUE` is set. Accepts only `'self'` and exact `https://` origins (rejects wildcards, `http:`, paths, credentials, and malformed URLs). Mirrors that exact allowlist in CSP `frame-ancestors` and omits `X-Frame-Options: DENY` only when that allowlist is active.
  - Enabled serving built `frontend/dist` assets from `:3000` when `Boolean(process.env.NGINX_PORT && process.env.APP_URL)` is true (single-port reverse-proxied container), without modifying `SERVE_FRONTEND` / `xdg-open` behavior.
- **`frontend/vite.config.ts`** (applied earlier, verified live):
  - Updated default `API_BASE_URL` / `WS_BASE_URL` port to `process.env.DEFAULT_APP_PORT || '3001'` on `127.0.0.1` so direct `:5173` proxies `/api` and `/ws` cleanly to `:3000`.

No changes were made to:
- `backend/src/routes/artifacts.ts` (artifact sandbox remains strictly isolated)
- `backend/src/services/sessionCookieService.ts` (`HttpOnly`, `SameSite=Strict`, `__Host-` prefix over HTTPS)
- `backend/src/utils/requestOrigin.ts` / `backend/src/middleware/cors.ts` (strict Origin/Host CSRF & CORS checks)
- `frontend/public/sw.js` (network-first navigation, API/WS never cached)

---

## 5. Remaining Platform Limitations & Why the Studio Preview Can Still Appear Blank

1. **Google AI Studio Auth Gate in Cross-Site Iframes (Platform Layer):**
   - If the user's browser blocks third-party cookies inside `https://aistudio.google.com` (Incognito, Chrome third-party cookie restrictions, Safari ITP, Brave Shields, or privacy extensions), `/__cookie_check.html` cannot set its test cookie or `applet-auth-bridge` cannot complete inside the iframe. **Workaround:** Allow third-party cookies for `aistudio.google.com` / `run.app`, or open the Development App URL directly in a top-level browser tab.
2. **External `aistudio.google.com` Preview UI Not Directly Accessible Here:**
   - Inside this container we cannot authenticate as `akanshaagnihotri09875@gmail.com` or capture a screenshot of the outer Google AI Studio Build UI tab. Therefore, final visual acceptance inside the actual Preview panel remains **unverified** and must be confirmed in your browser.
3. **Proxy `Host` Rewrite on `http://127.0.0.1:8080` (`403 CROSS_ORIGIN_REQUEST` on login):**
   - `POST http://127.0.0.1:8080/api/auth/login` with `Origin: http://127.0.0.1:8080` returned `403` (`"This request did not come from this site"`) with no `Access-Control-Allow-Credentials: true`, because the local `nginx` proxy drops `:8080` when forwarding `Host` to `:3000`.
   - `POST http://127.0.0.1:3000/api/auth/login` with `Host: ais-dev-...`, `Origin: https://ais-dev-...`, and `X-Forwarded-Proto: https` returned **`200 OK`**, `Access-Control-Allow-Credentials: true`, and `Set-Cookie: __Host-libre_session=...; Path=/; HttpOnly; Secure; SameSite=Strict`.
   - If the platform `nginx` preserves `Host: ais-dev-...` post-auth, login succeeds at top level; if it rewrites `Host` to `127.0.0.1:3000`, `CORS_ORIGIN`/`BASE_URL` must name the exact `APP_URL` or `nginx` must preserve `Host`.
4. **`SameSite=Strict` Session Cookies in Cross-Site Iframes (Intentional Security Control):**
   - Even after passing Google's auth gate, Libre WebUI's session cookie (`__Host-libre_session`) is `SameSite=Strict` without `Partitioned`. Browsers framing `https://ais-dev-...` inside `https://aistudio.google.com` will withhold that cookie on subsequent API requests inside the iframe. **Do not weaken this cookie policy**; use a top-level tab at the Development App URL for authenticated sessions.
5. **Artifact Sandbox Isolation (`/api/artifacts/sandbox`):**
   - Artifact previews intentionally retain `frame-ancestors 'self' http://localhost:* http://127.0.0.1:* file:`, `default-src 'none'`, `object-src 'none'`, `manifest-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `no-referrer`, `nosniff`, and no `allow-popups`. Through `:8080`, the injected `/_aistudio-iframe.js` script is intentionally blocked inside the artifact sandbox by `script-src`, while the sandbox still emits `libre-artifact:ready` on opaque `origin: "null"`.
6. **HMR WebSockets Disabled:**
   - The preview environment does not support Vite HMR WebSockets; after frontend edits, run `npm run build:frontend` so `:8080` serves updated bundles.

---

## 6. Test Evidence

| Test | Target | Result |
|---|---|---|
| Root HTML & headers | `http://127.0.0.1:8080/` | `200 OK`, `<title>Libre WebUI</title>`, `<div id="root">`, `frame-ancestors` matches `CSP_HEADER_VALUE`, no `X-Frame-Options: DENY` |
| API health | `http://127.0.0.1:8080/api/health` | `200 OK` (`{"success":true,"status":"alive","version":"0.47.0"}`) |
| Vite dev proxy | `http://127.0.0.1:5173/api/health` | `200 OK` (was `503`) |
| JS / CSS assets | `/assets/index-Dw9Gimpg.js`, `/assets/index-CNAlpm4Q.css` via `:8080` | `200 OK`, proper MIME types, `Cache-Control: public, max-age=31536000, immutable` |
| Platform script | `http://127.0.0.1:8080/_aistudio-iframe.js?v=b4dec409` | `200 OK`, `application/javascript` |
| Headless Chromium (`:8080`) | `http://127.0.0.1:8080/` | Setup screen rendered, `0` page errors, `0` CSP errors, `sw.js?v=0.47.0` active, expected `401` on unauthenticated `/api/auth/session` |
| Unauthorized framing check | `http://127.0.0.1:<random>` framing `:8080` | Blocked by CSP `frame-ancestors` |
| External URL redirect chain | `https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app/` | `302` → `/__cookie_check.html` → `302` `aistudio.google.com/applet-auth-bridge` → `302` `accounts.google.com/ServiceLogin` → `200` Google Sign-In |
| Shared URL probe | `https://ais-pre-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app/` | `HTTP/2 404` (`Google Frontend`) |
| Artifact sandbox check | `http://127.0.0.1:3000/api/artifacts/sandbox` | `200 OK`, opaque `origin: "null"`, emitted `libre-artifact:ready`, rendered test artifact inside strict CSP |
| Login CSRF check | `POST :8080/api/auth/login` vs `POST :3000/api/auth/login` (`Host=APP_URL`) | `:8080` → `403 CROSS_ORIGIN_REQUEST`; `:3000` with `Host=APP_URL` + `X-Forwarded-Proto: https` → `200 OK` + `__Host-libre_session` cookie |
| Security regression tests | `test-artifact-sandbox.mjs`, `test-static-assets.mjs`, `test-cors.mjs` | `6/6`, `2/2`, `17/17` passed |

---

## 7. Security Impact Assessment

- **Production CSP & Framing:** Unchanged (`frame-ancestors 'self'`, `X-Frame-Options: DENY`).
- **Authentication & Cookies:** Unchanged (`HttpOnly`, `SameSite=Strict`, `__Host-` prefix over HTTPS, `Origin` === `Host` CSRF checks).
- **CORS & Artifact Sandbox:** Unchanged (strict origin allowlist; opaque sandbox with `default-src 'none'`).
- **No bypasses introduced:** No public endpoints created, no DNS configured, no Google authentication bypassed.

---

## 8. Supported Workaround for Manual Acceptance

1. Open the Development App URL directly in a top-level browser tab signed into `akanshaagnihotri09875@gmail.com`:  
   `https://ais-dev-nzrziibfpoa7pjsce2tgsu-1040841962799.asia-southeast1.run.app`
2. If you specifically want to view inside the embedded Google AI Studio Preview panel, ensure third-party cookies are enabled for `aistudio.google.com` and `*.run.app` (and reload the Preview panel). Expect authenticated Libre WebUI sessions (`SameSite=Strict`) and sandboxed artifact previews to require opening the app URL directly in its own tab.
