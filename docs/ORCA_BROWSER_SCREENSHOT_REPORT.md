# ORCA Browser Screenshot Report (Stage 1 + Stage 2)

**Commit:** `4653ff8882684d4ca506a73105953724a3ccb11c`  
**Browser:** Real headless Chromium (Playwright) against live `http://localhost:9990`  
**Uncaught `pageerror`s:** `0`  
**Failed network requests observed:** `2` (`GET /api/plugins/status` → `404` — defect `ORCA-S1-002`)

| ID | Route & Viewport | Overflow (`px`) | Key Visual Observation | Screenshot File |
| --- | --- | --- | --- | --- |
| S1-01 | `/` (`1440×900`) | `0` | Clean HomePage, greeting, CTAs, `Active providers: 2 / 41`; **defect: `Available models: 0` & recent models show `Unavailable`** | `scratch/stage12_screenshots/S1-01-home-1440x900.png` |
| S1-02 | `/` (`1280×800`) | `0` | Clean laptop layout, no clipping | `scratch/stage12_screenshots/S1-02-home-1280x800.png` |
| S1-03 | `/models` (`1440×900`) | `0` | Tabs (`Connected Providers 2`, `Provider Catalog 41`), 11 filters render cleanly; **defect: `Model Catalog 0`** | `scratch/stage12_screenshots/S1-03-models-1440x900.png` |
| S1-04 | `/models` (`375×812`) | `0` | Clean mobile sidebar drawer | `scratch/stage12_screenshots/S1-04-models-mobile-375x812.png` |
| S1-05 | `/gallery` Generate (`1280×800`) | `0` | Honest unavailable notice, Settings deep links, ComfyUI guide | `scratch/stage12_screenshots/S1-05-gallery-generate-1280x800.png` |
| S1-06 | `/gallery` Understand (`1280×800`) | `0` | Understand tab renders cleanly | `scratch/stage12_screenshots/S1-06-gallery-understand-1280x800.png` |
| S1-07 | `/work` (`1280×800`) | `0` | Red `Runtime unavailable` badge + accurate prerequisite banner | `scratch/stage12_screenshots/S1-07-work-1280x800.png` |
| S1-08 | `/chat` (`768×1024`) | `0` | Tablet layout renders cleanly | `scratch/stage12_screenshots/S1-08-chat-tablet-768x1024.png` |
| S1-09 | `/chat` (`375×812`) | `0` | Mobile drawer overlay, zero horizontal overflow | `scratch/stage12_screenshots/S1-09-chat-mobile-375x812.png` |
| S2-01 | Fusion Modal (`1280×800`) | `0` | `ROUTER POLICY PREVIEW`, `Plan & Explain Route`, Judge & Synthesizer toggles, 6 result tabs, real history entry rendered | `scratch/stage12_screenshots/S2-01-fusion-panel-1280x800.png` |

*(Full directory: `C:\Users\Sasiv\AppData\Roaming\orca\agy-sessions\8bddf48e41517fe0486a32af27f7f478\brain\b9bfa3f4-f92f-4cfd-a67e-06174ddc736b\scratch\stage12_screenshots`)*
