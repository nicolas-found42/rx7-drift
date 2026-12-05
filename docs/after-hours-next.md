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

The captures cover 1280 × 720, 1440 × 900, 320 × 568, 390 × 844, and 568 × 320. They include welcome, live slide, bank, Wide view, pause, and the practice stages. Physical phones, gamepads, audible mix, and browsers other than Chrome were outside this pass.

[Before and after contact sheet](/Users/nicolas/.codex/visualizations/2026/12/05/01a243e9-1193-7863-993b-f4821784455b/after-hours-review/captures/after-hours-before-and-after.jpg) · [Practice corner contact sheet](/Users/nicolas/.codex/visualizations/2026/12/05/01a243e9-1193-7863-993b-f4821784455b/after-hours-review/captures/marked-practice-corner.jpg) · [Full browser assertions](/Users/nicolas/.codex/visualizations/2026/12/05/01a243e9-1193-7863-993b-f4821784455b/after-hours-review/fresh-browser.log)

## Adversarial review

Lena Ortiz, the selected first-session reviewer, challenged pause/input handling, the repeatable practice route, and tire feedback. Iteration 1 resolved seven findings. A fresh pass added reverse gate crossing, high-yaw exit rejection, bank preservation after a later impact, an early practice contact, and camera pointer cancellation. That pass had zero findings within scope across score and physics, course and HUD, and controls and camera. The ledger’s completion gate exited 0.

Pinned OpenRouter Jev `typesafe/jev-1.14` returned `typesafe/jev-1.14-20261014`. On the fresh pass it supported all eight factual test claims. The patch-review rubrics escalated on the sanitized summary. The assessment checked the actual code, logs, and matched frames locally, including the numeric comparison and contact cases flagged for review. [Review ledger](/Users/nicolas/.codex/visualizations/2026/12/05/01a243e9-1193-7863-993b-f4821784455b/after-hours-review/review.json) · [Gate result](/Users/nicolas/.codex/visualizations/2026/12/05/01a243e9-1193-7863-993b-f4821784455b/after-hours-review/gate.log) · [Jev completion receipt](/Users/nicolas/.codex/visualizations/2026/12/05/01a243e9-1193-7863-993b-f4821784455b/after-hours-review/receipts/2-completion.json)

## Reproduce

Run from the repository root. The browser commands use Playwright. Set `PLAYWRIGHT_MODULE` to an installed Playwright module file if it is outside this repository, and set `CHROME_PATH` to use an existing Chrome installation.

```sh
git show 632e88b:2/after-hours.html > /tmp/after-hours-original.html
node tests/after-hours.mjs rules /tmp/after-hours-original.html fresh
node tests/after-hours.mjs browser fresh
node tests/after-hours.mjs captures /tmp/after-hours-original.html /tmp/after-hours-captures
```
