# Stage 1 — Feature Access Map

Single source of truth for navigating every user-visible workspace capability after Stage 1.

| Feature                                                   | Route / Entry Point                       | Sidebar Group                 | Tab Bar / Home                         | Settings Deep Link                           |
| --------------------------------------------------------- | ----------------------------------------- | ----------------------------- | -------------------------------------- | -------------------------------------------- |
| Home Workspace                                            | `/`                                       | Workspace → Home              | Tab Bar Home                           | —                                            |
| New Chat                                                  | `/chat`                                   | Primary action                | Home → New Chat / `⌘⇧O`                | —                                            |
| Incognito Chat                                            | `/chat` (private state)                   | —                             | Home → Incognito / New Tab menu        | —                                            |
| Active Chat Session                                       | `/c/:sessionId`                           | Chat History                  | Home → Continue                        | —                                            |
| Models & Providers Hub                                    | `/models`                                 | Workspace → Models            | Home → Browse Models / Tab Bar New Tab | `libre:open-settings` `{ tab: 'plugins' }`   |
| Model Selector (in composer)                              | Chat composer (mobile & desktop)          | —                             | Execution mode strip inside dialog     | —                                            |
| Multi-Model Fusion (opt-in)                               | Composer button / Model Selector → Fusion | —                             | Fires `libre:open-fusion`              | —                                            |
| Images Workspace (Generate / Understand / Edit / History) | `/gallery`                                | Workspace → Images            | Home → Quick Access / New Tab menu     | `libre:open-settings` `{ tab: 'image-gen' }` |
| Agents Hub                                                | `/agents`                                 | Workspace → Agents            | Home → Agents / New Tab menu           | —                                            |
| Workflows DAG                                             | `/workflows`                              | Workspace → Workflows         | Home → Quick Access / New Tab menu     | —                                            |
| Artifacts Library                                         | `/artifacts`                              | Workspace → Artifacts         | Home → Quick Access / New Tab menu     | —                                            |
| Work Sandbox                                              | `/work`, `/work/:taskId`                  | Primary action (if permitted) | Home → New Work / `⌘⇧U`                | `libre:open-settings` `{ tab: 'plugins' }`   |
| Channels                                                  | `/channels`                               | More → Channels               | New Tab menu                           | —                                            |
| Notes                                                     | `/notes`                                  | More → Notes                  | New Tab menu                           | —                                            |
| Calendar                                                  | `/calendar`                               | More → Calendar               | New Tab menu                           | —                                            |
| Automations                                               | `/automations`                            | More → Automations            | New Tab menu                           | —                                            |
| Personas                                                  | `/personas`                               | More → Personas               | New Tab menu                           | —                                            |
| Evaluations                                               | `/evaluations`                            | More → Evaluations            | New Tab menu                           | —                                            |
| Strands (when enabled)                                    | `/strands`                                | More → Strands                | New Tab menu                           | —                                            |
| Knowledge & Documents                                     | Settings Modal                            | —                             | Home → Quick Access                    | `libre:open-settings` `{ tab: 'documents' }` |
| Provider Configuration                                    | Settings Modal                            | —                             | Home / Models / Images / Work          | `libre:open-settings` `{ tab: 'plugins' }`   |
| Image Generation Settings                                 | Settings Modal                            | —                             | Gallery setup diagnostic               | `libre:open-settings` `{ tab: 'image-gen' }` |
| Model Defaults                                            | Settings Modal                            | —                             | Gallery → Understand empty state       | `libre:open-settings` `{ tab: 'models' }`    |
