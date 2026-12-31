# Stage 1 — Screenshot Index

## Status: Pending Local Capture (ORCA / Windows 11)

Live browser screenshots were **not** captured inside the Linux build container because the Playwright Chromium executable is not installed:

```text
Executable doesn't exist at /ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell
```

No placeholder or fabricated screenshot entries are listed below.

## Required Captures for ORCA Verification

Capture these views across viewports `1440×900`, `1280×800`, `768×1024`, `390×844`, and `375×812` in both light and dark modes (plus Arabic RTL check):

| ID    | Route / View                                  | Expected Check                                                                                                   | Status  |
| ----- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------- |
| S1-01 | `/` (HomePage)                                | Greeting, primary CTAs, Continue, Recently Used Models, Providers & Models summary, Agents summary               | Pending |
| S1-02 | Expanded Sidebar                              | Grouped `Workspace` links + collapsible `More` group, active highlight                                           | Pending |
| S1-03 | Compact Sidebar (`w-16`)                      | Stacked 44px icon buttons with tooltips and zero clipping                                                        | Pending |
| S1-04 | `/models` (Model Catalog)                     | Search, provider dropdown, capability filters, Model Detail Panel                                                | Pending |
| S1-05 | `/models` (Connected / Provider Catalog)      | Honest status, model counts, deprecated warning when applicable                                                  | Pending |
| S1-06 | `ModelSelector` Dialog                        | Execution mode strip (`Chat`, `Decision` if present, `Fusion`, `Images`), capability filters, inline Detail View | Pending |
| S1-07 | `/c/:sessionId` Mobile (`390×844`, `375×812`) | Active-session ModelSelector visible and usable without horizontal overflow                                      | Pending |
| S1-08 | `/gallery` (Generate tab, unconfigured)       | Honest setup diagnostic, Settings deep links, optional ComfyUI instructions                                      | Pending |
| S1-09 | `/gallery` (Understand tab)                   | Vision model list or empty state with Model Settings / Browse Models actions                                     | Pending |
| S1-10 | `/agents` & `/work`                           | Scrollable mobile tab bar on Agents; clear prerequisite banner on Work when runtime disabled                     | Pending |
