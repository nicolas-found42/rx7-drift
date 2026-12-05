# After Hours driving update

The base is the red FD, independent tire forces, garage island, and bank-or-lose scoring in After Hours. Tokyo Garage Drift contributes an easier catch, visible tire smoke and rear-tire lines, and practice you can restart immediately. Tokyo B2F Drift contributes high-contrast floor targets and drag-to-orbit inspection. The art direction stays in the Shuto garage.

## Implementation plan

1. **Make clean banking a rule of the simulation.** Keep the link window. Require a short period of controlled forward travel before the chain banks. An impact, spin, or reverse exit discards pending points. After impact, scoring stays disabled until the car is clear of contact and back under control. Already banked points survive contact.
2. **Make the catch readable.** Add modest yaw damping when the player countersteers out of rear slip. Keep normal grip and the handbrake release behavior. Strengthen bounded tire smoke and its trail, and label scoring, exit recovery, and loss separately.
3. **Teach the first slide.** Offer an optional marked practice corner from the welcome and pause screens. The exercise uses a start line, an outward slide zone, and a marked exit. Reset repeats the attempt, and practice scoring has no effect on free-session best.
4. **Bring over camera orbit.** Let players drag the chase views around the car, with an obstacle-aware camera that returns to the driving view. Keep Chase, Wide, and Bonnet keyboard switching. Fix native focused button activation, pause focus, and compact score layout.

## Acceptance

- Clean keyboard runs and fixed-step cases can score and bank, with banked score preserved through contact and best through reload.
- Wall rebounds, repeated contacts during hit cooldown, spinouts, stopped sideways exits, and reverse travel earn zero pending or new banked points. A later independent clean slide can score.
- The practice corner takes a grip-only pass, a clean slide, and a contact run through different outcomes. Its floor cues and instructions agree with the live step.
- Welcome and Pause accept Space on a focused action. Focus stays inside Pause, leaving the window clears input, and steering aliases and simultaneous touch actions remain usable.
- A fresh offline page starts, all three presets work, and drag releases cleanly. Matched headless desktop, phone, and landscape captures show the scene, driving, and controls before and after.

## Verified results

| Probe | Observed result |
| --- | --- |
| Public keyboard run in offline Chrome | Banked 6 points with zero hits. Reload cleared the session score and restored the best of 6. |
| Wall contact during the hit-counter cooldown | Cleared 4.23 pending points while the hit counter stayed at zero. The rebound added zero banked points. |
| Contact after a successful bank | Preserved the 5 banked points and displayed “Contact” because no chain was pending. |
| Controlled-exit rules | Rejected stationary, sideways, reverse, high-yaw, and held-handbrake exits. A separate slide after recovery banked successfully. |
| Marked practice | The grip-only run missed the slide. The clean run completed the corner, banked 5, and left the free-session best at zero. Contact before the exit produced a specific retry cue. |
| Identical late-catch input | Terminal body slip fell from 45.6° to 25.3° in the isolated simulation. This is one matched input sequence. |
| Identical screenshot replay | The original banked 8 and the upgrade banked 5. Thicker tire trails and a stronger smoke layer remain visible, with separate Scoring and Banked messages. |
| Controls and cameras | Focused Space starts and resumes. Pause contains and restores focus, blur clears throttle, and the 320 px gas-plus-steer chord works. Both chase cameras recenter after release. The Wide run also exercised pointer cancellation. Bonnet stays fixed. |

The original upgrade captures covered 1280 × 720, 1440 × 900, 320 × 568, 390 × 844, and 568 × 320. They included welcome, live slide, bank, Wide view, pause, and the practice stages. Physical phones, gamepads, audible mix, and browsers other than Chrome were outside that pass.

The browser suite also covers held-key repeat after pause, a real WebGL context loss and keyboard reload, projected practice gates, and live practice HUD clearance in 320 × 240 and 568 × 320 touch viewports. The commands below regenerate the assertions and captures. [Test harness](../tests/after-hours.mjs)

## Jev during development

The follow-up review used the examples in `research/typesafe-pages` at commit `78738f4` and OpenRouter Jev `typesafe/jev-1.14`. Its returned revision was `typesafe/jev-1.14-20261014`. Model calls belong to the review session. Players and local regression runs need only the game file or the tools listed below. [Pinned cookbook snapshots](https://github.com/WeBuildDatabases/jev-job-by-job/tree/78738f4c79833fa3bb14fd673268af1fd9fac602/research/typesafe-pages)

| Recipe | Application in the After Hours review |
| --- | --- |
| [Guardrails](https://github.com/WeBuildDatabases/jev-job-by-job/blob/78738f4c79833fa3bb14fd673268af1fd9fac602/research/typesafe-pages/llm_guardrails.md) | `jev_screen` screened reference text on intake. Borderline results were inspected before the relevant recipe passages informed the review. |
| [Semantic find](https://github.com/WeBuildDatabases/jev-job-by-job/blob/78738f4c79833fa3bb14fd673268af1fd9fac602/research/typesafe-pages/semantic_find.md) | `jg` found input and lifecycle code. `jev_find` found the candidate that explains how to reject a forced match. An absent-answer control ranked a winner too, so the existence check ruled out using it as evidence. |
| [Citation check](https://github.com/WeBuildDatabases/jev-job-by-job/blob/78738f4c79833fa3bb14fd673268af1fd9fac602/research/typesafe-pages/citation_check.md) | The `audit` command checks local link targets. `jev_verify` checks claims against separate browser and rule logs, including unsupported and contradicted controls. |
| [Parallel questions](https://github.com/WeBuildDatabases/jev-job-by-job/blob/78738f4c79833fa3bb14fd673268af1fd9fac602/research/typesafe-pages/parallel_questions.md) | Separate findings share a single claim-verification request. Each claim keeps its own verdict. The command runner records the real exits and the fresh review uses new checks. |

## Reproduce

Run from the repository root with npm and Node.js 22.18+ (22.x) or 24+. The test harness imports the TypeScript rules and physics modules directly. Run `npm ci` and `npm run build:check` to verify the standalone file before testing. Install Playwright and Chromium in a scratch directory. If Chromium is already available locally, set `CHROME_PATH` to its executable and skip the browser install command.

```sh
review_dir=$(mktemp -d)
npm install --prefix "$review_dir" playwright@1.65.2
"$review_dir/node_modules/.bin/playwright" install chromium
export PLAYWRIGHT_MODULE="$review_dir/node_modules/playwright/index.mjs"
git show 632e88b:2/after-hours.html > "$review_dir/original.html"
git show 3dac1dd:index.html > "$review_dir/baseline.html"
git show e1d0ed9:index.html > "$review_dir/pre-refactor.html"
node tests/after-hours.mjs rules "$review_dir/original.html" fresh
node tests/after-hours.mjs browser fresh
node tests/after-hours.mjs browser cold-start
node tests/after-hours.mjs review "$review_dir/pre-refactor.html"
node tests/after-hours.mjs captures "$review_dir/baseline.html" "$review_dir/captures"
node tests/after-hours.mjs audit
```

The review command verifies that a copy of `index.html` can start and drive offline. It exercises the live frame loop with a controlled clock at 120, 60, and 24 FPS. It also checks Web Audio failure recovery, a delayed audio resume during Pause, and render pass counts on the welcome and pause screens. When given the pre-refactor HTML, it compares scene mesh buffers byte for byte.
