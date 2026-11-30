# Graphics and driving HUD matrix, 30 November 2026

The R1–R3 exit checks ran on Boat with Playwright 1.65.2, headless Chromium and SwiftShader.
The renderer column comes from the Low and High runner logs and the Ultra JSON report. The UI and
accessibility columns come from their per-case JSON reports. Every case used the requested settings
and reported zero WebGL or page errors.

| Quality | Weather | Renderer assertions passed | Driving UI | Accessibility assertions passed |
|---|---|---:|---|---:|
| Low | Dry | 260/260 | Passed | 106/106 |
| Low | Rain | 260/260 | Passed | 106/106 |
| Low | Fog | 260/260 | Passed | 106/106 |
| Low | Snow | 260/260 | Passed | 106/106 |
| High | Dry | 260/260 | Passed | 106/106 |
| High | Rain | 260/260 | Passed | 106/106 |
| High | Fog | 260/260 | Passed | 106/106 |
| High | Snow | 260/260 | Passed | 106/106 |
| Ultra | Dry | 260/260 | Passed | 106/106 |
| Ultra | Rain | 260/260 | Passed | 106/106 |
| Ultra | Fog | 260/260 | Passed | 106/106 |
| Ultra | Snow | 260/260 | Passed | 106/106 |

The renderer tests checked repeated draws and quality transitions. The UI and accessibility runs
checked the first rendered frame on each page and continued testing input, focus and layout.
The driving UI checked the 75% road view minimum at 1440 × 900 in every case.
[Matrix commands](../reference/development.md)
