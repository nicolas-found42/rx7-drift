# RX-7 Tokyo Garage Drift — QA results

Deliverable: `rx7-drift-garage.html` (standalone, Three.js 0.170.0 inlined). Sources: `game.js`, `template.html`, `build.py`.
All QA ran headless (CDP trusted input) with `setMuted(true)` before START. Shipped game defaults to unmuted.

## Verified (final build = qa/live_13.html)

| Area | Check | Result |
|---|---|---|
| Steering | left increases heading 90→215.9, steer 30–35° builds and returns to 0; slalom headings [115.7, 98.6, 77.3, 69.2]; L+R cancel to 0, release → +32.5; touch button 35.5→0 | PASS |
| Weight transfer | left turn roll +5.5°, right turn −5.5° (outward lean); braking pitch +2.6° nose-down; accel −4° nose-up | PASS |
| Drift | handbrake kick @48 km/h + countersteer: slip 11–15° held 1.8 s+, no sign flip, score accrues | PASS |
| Collisions | wall 35→1 km/h contained; ramp barrier blocks at x 22.57; pillar hit yaws car; cones kick & count once; cone stops at barrier (no tunnel); wall rub scrapes 0.27→0.48 without counting | PASS |
| Restart | R / button mid-drift → START, score 0, cones re-homed, banner cleared; 50× spam clean | PASS |
| Reverse | gear R, steering inverts, governor caps 32 km/h | PASS |
| Audio | ctx running; engine gain 0.16→0.42; skid 0.42; thump/shift events logged while muted | PASS |
| Mute | HUD button, M key, pause toggle all set master 0/0.9; localStorage persists across reload; aria-pressed + icon swap | PASS |
| Narrow 390×844 | touch mode on, 5 buttons 56–74 px in view, no overflow, speedo/score/buttons non-intersecting | PASS |
| Flicker | 10 settled frames byte-identical (0/255); draw calls 151–158 stable | PASS |
| Robustness | NaN → self-reset; step(10) grind finite; visibilitychange pauses; blur clears keys | PASS |
| Console | only the intentional NaN-injection entry across all passes | PASS |
| Performance | fresh page 60 fps, 158 draw calls, ~7k tris (in-session decay is the headless session) | PASS |

## Research matrix (qa/test-situations.md, 62 situations)
9 lead findings → 4 fixed (frozen drift banner, unbounded reverse, cone tunneling, near-dead collision yaw), 1 refuted (gear hunt: 2 transitions / 6 s), accepted arcade behavior: forward limiter effectively dead (upshift precedes cut), mild lift-off oversteer, camera swing in fast reverse.

## Jev gate (jev_gate, 2 runs)
Run 1: 12 verified / 1 contradicted (weight-transfer wording) / 3 unsupported (bundled claims).
Run 2 (verbatim code excerpts, precise claims): 15 verified / 0 contradicted / 1 unsupported (mute — evidence trimmed; re-verified directly above). Patch review still escalates: composite 0.659 < 0.70 floor, spec_match confidence 0.32 on static review — needs human review, no defect identified.

## Known limitation
QA teleporting the car into a wall-graze band logs one collision at spawn; not reachable in play (restart spawns 8.3 m from any wall).
