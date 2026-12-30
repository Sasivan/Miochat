# Third-Party Notices & Attribution Records

This project builds on and/or evaluates the following open-source projects. All upstream copyright notices and license obligations are preserved.

---

## Primary Upstream Foundation (Adopted)

### Libre WebUI (`libre-webui/libre-webui`)

- **URL:** https://github.com/libre-webui/libre-webui
- **Pinned Version:** `v0.47.0`
- **Pinned Commit:** `686b7ee98f1830c1c61d3c714f832732411e38b5`
- **License:** Apache License, Version 2.0 (see `/LICENSE`)
- **Copyright / Stewardship:** Copyright 2025 Kroonen AI, Inc. (governed by upstream `CHARTER.md`).
- **Modifications in Stage 0:** None to upstream source files. Stage 0 records architecture, contracts, research, and setup documentation only.

---

## Bundled / Evaluated Ecosystem Projects

| Project            | URL                                                    | Inspected Ref               | License                                         | Status in This Repo                                            |
| ------------------ | ------------------------------------------------------ | --------------------------- | ----------------------------------------------- | -------------------------------------------------------------- |
| MCP TypeScript SDK | https://github.com/modelcontextprotocol/typescript-sdk | `v2.6.0` (`09a097deb995`)   | Apache-2.0 / MIT (docs CC-BY-4.0)               | Reused via Libre WebUI backend dependencies                    |
| Monaco Editor      | https://github.com/microsoft/monaco-editor             | `v0.58.0` (`0418f2436ebd`)  | MIT                                             | Deferred to Stage 4 (not bundled yet)                          |
| Playwright         | https://github.com/microsoft/playwright                | `v1.66.1` (`854ed017757d`)  | Apache-2.0                                      | Reused via Libre WebUI frontend devDependencies (86 E2E specs) |
| Promptfoo          | https://github.com/promptfoo/promptfoo                 | `0.128.0` (`15b41af8dd50`)  | MIT                                             | Deferred to Stage 3 evals (not bundled yet)                    |
| LiteLLM            | https://github.com/BerriAI/litellm                     | `v1.115.1` (`5b900033d152`) | MIT (core) / Commercial (`litellm/enterprise/`) | Evaluated only — NOT adopted                                   |
| LibreChat          | https://github.com/danny-avila/LibreChat               | `v0.8.9` (`991b5a5fd23f`)   | MIT                                             | Evaluated only — NOT adopted                                   |
| Open WebUI         | https://github.com/open-webui/open-webui               | `v0.14.3` (`8f8ff29b4c6e`)  | Open WebUI License (BSD-3 + branding clause)    | Evaluated only — NOT adopted                                   |

---

## Architectural Reference (Concepts Only — No Code Copied)

### Mioai / FusionRelay (`Sasivan/Mioai`)

- **URL:** https://github.com/Sasivan/Mioai
- **Inspected Commit:** `c4de099419b8562d3c1bd04e6b1dce9c81f522bd`
- **License Status:** **No `LICENSE` file found (`HTTP 404` on 2026-12-28).**
- **Handling Policy:** Referenced solely for provider routing, round-robin key rotation, cooldown, failover hierarchy, and task-rating architectural concepts. **Zero source files copied.** Original repository was not modified.

---

## Stage 0 Preview Portal Dependencies

This Stage 0 documentation portal preview uses:

- `react` & `react-dom` (MIT)
- `lucide-react` (ISC)
- `tailwindcss` / `@tailwindcss/vite` (MIT)
- `vite` (MIT)
- Fonts: `Plus Jakarta Sans` and `JetBrains Mono` (SIL Open Font License 1.1)
