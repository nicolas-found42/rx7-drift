# Tokyo Garage Drift (RX-7 FD3S) — QA Test-Situation Matrix

Generated 2026-12-04 from full read of `game.js` (~1423 lines; all cites are game.js unless suffixed `.html` for template.html) and `template.html`. Read-only analysis — no project file modified; the shipped game stays unmuted-by-default (tests only flip the test browser's localStorage flag and restore it).

**Extends, does not repeat**, existing coverage: straight-line acceleration, wall collision at speed, cone hit at launch, handbrake basics, mute persistence (basic), restart resets (basic), narrow-screen touch layout, stationary flicker (basic), first-frame camera placement.

---

## 0. Harness execution model (read before running anything)

- `__game.step(sec)` (1411-1415) runs `physStep(H)+resolveCollisions()+updateScore(H)` at H=1/120 — deterministic, rAF-independent. It does **not** run camera, HUD, audio, effects-puffs sampling at frame granularity, or the starter ramp (all live only in `frame()`, 1343-1369). Any camera/FOV/audio/HUD/banners assertion must interleave real rAF frames (drive with `press()`, then wait real frames).
- `effects(sec)` inside `step()` gets the whole `sec` as one dt: `stampSkid` rejects segments > 3 m (753), so use `step(0.05)` chunks when skid deposition matters.
- Trusted input: CDP `Input.dispatchKeyEvent` for keyboard-path tests; `press(k,down)` (1410) writes the same `keys` object (1071) for physics-shape tests.
- Touch buttons (1094-1103) can only be exercised with synthetic `PointerEvent` dispatch in this harness (CDP mouse = single pointer; see Untestable §U5).
- Audio needs user activation: fire one trusted click/keydown before `startGame()`, assert `telemetry.audio.ctxState === 'running'` (121) before any D-test. All tests run muted (`setMuted(true)` → master 0, 115-118); internal gains still report (142-143) so logic is verifiable silently.
- White-box setup: `window.__game.car` is a public QA ref (1421); setting `car.x/z/h/vx/vz` before `step()` is legitimate scenario setup (used in B/C). A-tests avoid it except A15.
- Headless rAF may throttle: keep rAF-dependent assertions to ≤ 2 s windows; prefer `step()` for all timed physics.

## 1. Index (62 situations)

| ID | Situation | Exec mode |
|----|-----------|-----------|
| A1 | Reverse engagement & creep from standstill | step |
| A2 | Reverse→forward transition under throttle | step |
| A3 | Steering geometry while reversing | step |
| A4 | Handbrake dead-zone below 0.4 m/s | step |
| A5 | Handbrake at high speed (spin initiation) | step |
| A6 | Spin-out recovery via countersteer | step |
| A7 | Throttle-on drift sustain + mult ladder | step+rAF |
| A8 | Lift-off oversteer probe (expected absent — LEAD) | step |
| A9 | Brake-induced weight-transfer turn-in probe | step |
| A10 | Standing burnout (throttle+HB at standstill) | step |
| A11 | Full-throttle figure-8 around painted ring | step |
| A12 | Low-speed kinematic blend zone (<3 m/s) | step |
| A13 | Redline limiter: dead forward, live in reverse (LEAD) | step |
| A14 | Gear hunt 1↔2 below ~14.8 m/s (defect) | step |
| A15 | NaN guard injection | step (white-box) |
| B1 | Head-on wall impact + restitution | step |
| B2 | Wall scrape (audio.scrape > 0, no collision count) | step+rAF |
| B3 | Angled pillar hit yaw-spin (weak — LEAD) | step |
| B4 | Ramp barrier block | step |
| B5 | Bollard tap below thump threshold | step |
| B6 | Multi-cone kick & distinct-cone counting | step |
| B7 | Cone trajectory & resting position (hook needed for strict) | step |
| B8 | Collision combo penalty (mult reset, score retained) | step |
| B9 | Hit during drift → frozen banner (defect) | step |
| C1 | Camera clamp at all four walls | rAF |
| C2 | Camera while reversing (front-swing — LEAD) | step+rAF |
| C3 | FOV growth with speed | step+rAF |
| C4 | Roll/pitch sign conventions (outward lean) | step+rAF |
| C5 | Shake decay after impact | rAF |
| C6 | First-frame camera placement / stale-bundle detection | reload+rAF |
| C7 | Menu orbit camera & FOV damp to 55 | rAF |
| D1 | Mute mid-skid (master→0, internal gains alive) | step+rAF |
| D2 | Mute mid-collision (thump path silent) | step+rAF |
| D3 | Unmute restores 0.9 + localStorage '0' | rAF |
| D4 | Mute persistence pre-init across reload | reload |
| D5 | Pause fades engine/skid gains | rAF |
| D6 | Starter rev ramp 1400↔2600 window | rAF |
| D7 | Skid gain follows saturation telemetry (formula) | step+rAF |
| D8 | Gear-shift tick storm leaves no errors (indirect) | step+rAF |
| E1 | Key repeat flooding | CDP keys |
| E2 | Left+Right simultaneously (steer cancel) | CDP keys |
| E3 | Throttle+brake together (reverse flip-flop) | CDP keys/step |
| E4 | Touch buttons: synthetic multi-pointer & pointerleave | synthetic PE |
| E5 | HUD values at speed (speed/rpmFill/hot/gear label) | step+rAF |
| E6 | Combo pill display rules (runPoints>30 gate, bump) | step+rAF |
| E7 | Score comma formatting >999 + best persistence | step |
| F1 | Restart mid-drift (driftEndT not reset — defect) | step |
| F2 | Restart during collision contact | step |
| F3 | Pause during drift → resume continuity | step+rAF |
| F4 | visibilitychange auto-pause (synthetic only) | synthetic event |
| F5 | startGame double-invoke idempotence | rAF |
| F6 | Enter starts from menu; no-op in play | CDP keys |
| F7 | R restart guard: menu/play/paused | CDP keys |
| F8 | window blur clears keys | synthetic event |
| G1 | Extended stationary pixel stability (N=20, play+paused) | rAF+shots |
| G2 | Draw-call/geometry/texture stability while driving | step+rAF |
| G3 | Cross-reload determinism of step() scripts | reload+step |
| G4 | Z-fighting probe near floor decals, low camera | white-box+shots |
| H1 | Rapid restart spam ×50 | step |
| H2 | step(10) long-run stability & wall grind | step |
| H3 | Resize during play incl. touch-mode toggle | metrics |
| H4 | devicePixelRatio clamp at 2 | metrics |

---

## A. Driving physics edge cases

### A1 — Reverse engagement & creep from standstill
- **Setup:** fresh reload → `startGame()`; keys cleared.
- **Execute:** `press('down',true)`; `step(0.25)` ×12, sampling telemetry every chunk.
- **Pass:** telemetry.gear === 'R' within 0.5 s; vLong < 0 by 0.5 s; speed ≥ 5 m/s by 3 s; gear stays 'R' the whole time (no shift ticks — shift guard 836); `audio.shift` never creates errors; heading stays 90°±1°.
- **Why:** direction latch flips on `inDown && vLong<0.5` (871), reverse drive force `-engineForceMax` with ratio 3.48 (829, 885); reverse ratio is unreferenced elsewhere — top reverse speed is unbounded (see A13/H2).

### A2 — Reverse→forward transition under throttle
- **Setup:** A1 to ~5 m/s reverse, straight.
- **Execute:** `press('down',false)`; `press('up',true)`; `step(0.1)` ×15.
- **Pass:** while vLong < −0.5 the car brakes (decel ≥ 6 m/s² — `brakeMax` 9800/1240, 887); once vLong > −0.5 gear flips to 1 within one substep (872) and kmh climbs; heading change ≤ 2° total; no NaN; no error events.
- **Why:** transition threshold −0.5 m/s (872) means a full brake-to-zero before forward drive resumes — if the flip fires late the car sits in dead-zone; early = gear slam.

### A3 — Steering geometry while reversing
- **Setup:** A1 to ~4 m/s reverse, straight.
- **Execute:** `press('left',true)`; `step(0.1)` ×10; sample headingDeg.
- **Pass:** headingDeg **decreases** ≥ 15° over 1 s (yaw sign inverts with vLong<0 via kinematic blend 937-939); telemetry.driftActive stays false the entire time even if slipDeg > 10 (1050 requires `!car.reversing`); no score accrues.
- **Why:** reverse steering sign (938 `wKin = vLong/L*tan(steer)`) and the reverse drift-score exclusion (1050) are both easy to regress silently.

### A4 — Handbrake dead-zone below 0.4 m/s
- **Setup:** reverse to ~0.3 m/s, stop inputs, settle 0.5 s.
- **Execute:** `press('hand',true); press('left',true)`; `step(0.1)` ×5; then reset, repeat at 3 m/s forward.
- **Pass:** at 0.3 m/s: |Δheading| < 1.5° over 0.5 s (hb force gated at 904); at 3 m/s: slipRearDeg ≥ 15° within 0.5 s. Note `capR *= 0.3` (917) applies at any speed — only the decel force is gated.
- **Why:** the `Math.abs(vLong) > 0.4` gate (904) creates a discontinuity exactly in the parking-manoeuvre band.

### A5 — Handbrake at high speed
- **Setup:** `car.x=-25; car.z=0; car.h=Math.PI/2` (white-box), full throttle ~2.5 s → ≥ 20 m/s (long east lane).
- **Execute:** `press('hand',true); press('left',true)`; `step(0.05)` ×20.
- **Pass:** slipRearDeg ≥ 25° within 1 s; speed ≤ 20 m/s within 1 s (hb decel 5200/1240 ≈ 4.2 m/s², 904-905); implied yaw rate (ΔheadingDeg/Δt) ≤ 195°/s (clamp ±3.4 rad/s at 940); collisions === 0.
- **Why:** spin entry, w clamp (940) and combined-slip ellipse (915-916) are the core drift feel; regressing the clamp produces flat-spin NaN-adjacent behavior.

### A6 — Spin-out recovery via countersteer
- **Setup:** end state of A5 (car spinning, slipRearDeg > 25°).
- **Execute:** `press('hand',false)`; release left, `press('right',true)` + hold up; `step(0.1)` ×30.
- **Pass:** |slipDeg| < 10° within 3 s; yaw rate < 30°/s by 3 s; no NaN; no wall hit (collisions unchanged); stabilizer visibly works — extend a variant holding the spin 2 s first: recovery still ≤ 5 s.
- **Why:** post-peak falloff (924-926) + stabilizer `−w*(0.42…1.57)` (934) must dominate, else spins are unrecoverable (arcade-fatal).

### A7 — Throttle-on drift sustain + mult ladder
- **Setup:** 13 m/s straight, mid-lot.
- **Execute:** `press('hand',true)` 0.4 s (`step(0.05)` ×8) → `press('hand',false)`, keep `up` + partial left countersteer; `step(0.1)` ×40; rAF 1 s at end for HUD.
- **Pass:** driftActive true within 0.5 s of release (gate 1050: speed>6.5, slipDeg>10); sustained ≥ 4 s → mult ≥ 2 (2.2 s ladder, 1054); score rate ≥ (slipDeg*0.32+4)*speed*0.055*mult −20% (1055); slipRearDeg stays 12–40°; `capR` sustain boost engaged is implied by sustained slip with throttle (918).
- **Why:** the `*1.07` sustain term (918) and mult ladder (1054) are the two knobs that make drifting *rewarding*; both silent regressions.

### A8 — Lift-off oversteer probe (LEAD: expected absent)
- **Setup:** two identical passes at 15 m/s in a sustained full-left circle (steer latched).
- **Execute:** pass 1 throttle on 2 s; pass 2 identical but `press('up',false)` at t=0; compare mean |slipRearDeg| and yaw rate over the 2 s.
- **Pass (measurement):** delta recorded; expectation per code: |ΔslipRear| < 2° — engine braking is ≤ ~77 N (879: `26 + rpm*0.006`), and removing drive force *raises* rear ellipse capacity (916). If a real lift-off slide appears, flag as surprising.
- **Why:** lift-off oversteer is a genre staple players will try first; today the physics says it can't happen (LEAD, not verified in-browser).

### A9 — Brake-induced weight-transfer turn-in probe
- **Setup:** two passes at 20 m/s straight.
- **Execute:** at t=0 both runs add `left`; run A coast, run B `down` simultaneously; measure headingDeg change over first 0.5 s and pitchDeg.
- **Pass:** pitchDeg > +0.3° during braking within 0.5 s (nose-down, 1116: `pitchT = −ax*0.032`); turn-in comparison recorded. LEAD: analysis says front load +28% (897) is cancelled by the brake ellipse term (906, 915) → brake turn-in should be ≈ equal or *worse*; flag if brake turn-in is ≥ 15% better (would indicate sign bug).
- **Why:** weight transfer signs (897-898) feed every grip calc; a flipped sign would make braking add front grip unrealistically.

### A10 — Standing burnout
- **Setup:** standstill.
- **Execute:** `press('up',true); press('hand',true)`; `step(0.1)` ×30.
- **Pass:** vLong stays < 1.5 m/s once hb engages above 0.4 m/s (904); rpm ≈ 3500 (floor `idle+throttle*2600`, 833); telemetry.audio.skid < 0.08 (satR speed-gated at 929 × 1360); no puffs (needs speed>5, 1147).
- **Why:** burnout is expected to "work" by players; the speed gates make it nearly silent/static — verify intentional (LEAD on design intent).

### A11 — Full-throttle figure-8 around the painted ring
- **Setup:** `car.x=-10; car.z=0; car.h=Math.PI/2`; ring decal is R≈6.08 m solid + 5.05 m dashed around (0,0) (443-452).
- **Execute (scripted, deterministic):** policy loop with `step(0.05)` chunks for 20 s: hold `up`; every 0.6 s tap `hand` 0.25 s; steer left for first half, right for second half (direction flip at t=10 s).
- **Pass:** net |Δheading| ≥ 360° in each half; telemetry.score ≥ 150; collisions === 0; all samples |x|,|z| ≤ 12; driftActive on ≥ 40% of samples.
- **Why:** the ring is the advertised play pattern (menu copy, template.html:256); min turn radius L/tan(steerMax) ≈ 4.5 m < 6.08 m proves feasibility — failure = steering/handbrake regression.

### A12 — Low-speed kinematic blend zone (<3 m/s)
- **Setup:** creep forward to ~0.8 m/s.
- **Execute:** `press('left',true)`; `step(0.1)` ×10; then repeat at 8 m/s.
- **Pass:** at 0.8 m/s: yaw rate ≈ 13.4°/s ±25% (= v/L·tan(steerMax), 938; steerMax≈0.614 at 0.8 m/s via 859) and slipDeg ≈ 0 (vLat suppressed, 941); at 8 m/s: yaw rate measurably different from kinematic prediction and slipDeg > 3° (dynamic model, 932-934).
- **Why:** the `(1-sBlend)*0.9` blend (937-939) is what keeps parking-lot manoeuvres from oscillating; the crossover at ~1.2–3.4 m/s is where physics-model bugs surface as visible twitch.

### A13 — Redline limiter: dead forward, live in reverse (LEAD)
- **Setup:** long east lane (B1 setup).
- **Execute:** forward: full throttle 6 s `step(0.1)`, sample rpm every chunk; reverse: `car.h=-Math.PI/2` mid-lot, hold `down` 12 s.
- **Pass forward:** rpm < 8400 at every sample (upshift fires at 8300 before the 8500 cut can matter — 837-838 vs 849); gear reaches ≥ 4 only if speed ≥ 48.7 m/s (wheel-rpm table, §Appendix) — in-garage expect max gear 2–3.
- **Pass reverse:** rpm ≤ 8700 always (clamp 834); gear stays 'R' (guard 836); speed ≥ 12 m/s achieved; once ≥ 20 m/s rpm pins near 8700 with drive cut ×0.25 (849).
- **Why:** the limiter (849) is effectively dead code in forward gears and reverse has no governor (computed equilibrium ≈ 65 m/s ≈ 234 km/h backwards) — document as accepted-arcade or fix (LEAD: equilibrium computed, not measured).

### A14 — Gear hunt 1↔2 below ~14.8 m/s (defect candidate)
- **Setup:** standstill.
- **Execute:** full throttle `step(0.1)` ×60, sampling telemetry.gear each chunk; then a coast variant: reach 8 m/s, release throttle, 5 s more.
- **Pass (documents the defect):** ≥ 6 gear transitions within the first 5 s while speed < 14.8 m/s; period ≈ 0.8–0.9 s; oscillation stops once speed ≥ 14.8 m/s (2nd-gear wheel-rpm ≥ 3600). Coast variant oscillates too.
- **Why:** `shiftDown 3600` (810) sits *above* the 2nd-gear wheel rpm for all v < 14.8 m/s (rpm = v·243.7, 831-832), so the box downshifts, rpm snaps > 8300, upshifts, decays below 3600 again (833 floor is only 3500 under throttle) — permanent 1↔2 flicker + shift ticks (838) in normal driving.

### A15 — NaN guard injection
- **Setup:** running game.
- **Execute (white-box, public ref):** `__game.car.vx = NaN`; `step(0.05)`; read telemetry + `window.__errors`.
- **Pass:** `__errors` gains `'physics NaN — reset'` (956-959); telemetry.x===-24, z===13, headingDeg===90, speed 0 (1281-1287); `render()` still succeeds; no uncaught exception.
- **Why:** the only self-healing path in the sim; also proves the guard doesn't loop (resetCar clears vx).

---

## B. Collisions & props

### B1 — Head-on wall impact + restitution
- **Setup:** `car.x=-25; car.z=0; car.h=Math.PI/2` (east wall face x=31.2, collider 356), full throttle ~2.5 s → impact ≈ 20 m/s.
- **Execute:** `step(0.05)` through impact + 1 s.
- **Pass:** collisions ≥ 1 (cooldown 350 ms per id, 1003-1004); post-impact |vx| ≈ 0.24·|vx_pre| ± 30% (restitution 1+0.24 at 992); car.x ≤ 30.35 (failsafe 1018); shake/thump fired (imp>1.2 → 1006); comboBreak ran (mult 1).
- **Why:** restitution constant and the two-circle collider (968) define all crash feel; also validates the failsafe never fights the collider.

### B2 — Wall scrape (audio.scrape > 0, collisions stays 0)
- **Setup:** `car.x=0; car.z=20.6; car.h=-Math.PI/2` (0.6 m from north wall face z=21.2 — inside collisionR 0.78).
- **Execute:** `press('up',true)`; `step(0.1)` ×30 (car rubs along wall at ≤ 8 m/s); interleave rAF 0.5 s; read telemetry.audio.scrape.
- **Pass:** audio.scrape ≥ 0.12 sustained (scrapeLevel = |vt|/10 at 1013, gain ×0.3 at 138, settle tc 0.05); **collisions === 0** (resting-contact branch, 1009-1014 — vn ≥ 0 must not count); no thump.
- **Why:** distinguishes scrape from impact — if scraping increments `collisions`, every wall-riding drift run gets comboBroken.

### B3 — Angled pillar hit yaw-spin (LEAD: impulse near-zero)
- **Setup:** `car.x=-10; car.z=3; car.h=0.4` aimed offset at pillar (−5,5) (colliders 377).
- **Execute:** full throttle `step(0.05)` through impact + 0.5 s.
- **Pass:** Δheading ≥ 1° within 0.5 s post-impact and car pushed ≥ 1.2 m clear in 1 s; collisions === 1. LEAD: computed impulse ≈ 0.04 rad/s at 5 m/s impact (`cross*j*0.16/Iz*60`, 998-1000) — if Δheading < 1°, the "yaw-spin the car" feature is effectively absent; flag.
- **Why:** angled pillar spins are a listed design behavior; the spin term may be numerically dead.

### B4 — Ramp barrier block
- **Setup:** `car.x=20; car.z=8; car.h=Math.PI/2` (rampbar collider at 24.6, hx 0.2, hz 2.9 — 492).
- **Execute:** full throttle `step(0.1)` ×20.
- **Pass:** car.x never exceeds 24.5 after contact (face 24.4 − R 0.78 + correction jitter); collisions ≥ 1; vz stays |< 1| (bar long in z, normal is x); car never reaches ramp visual at x≥26.
- **Why:** the ramp is "visual, blocked" (486-492) — a tunneling or pass-through here puts the car inside the ramp mesh.

### B5 — Bollard tap below thump threshold
- **Setup:** `car.x=-6; car.z=21.1; car.h=Math.PI/2` aiming bollard (−8? no — use (12,21.1)): `car.x=9; car.z=21.1; car.h=Math.PI/2`, creep 1.5 m/s.
- **Execute:** `step(0.05)` through contact + 0.5 s.
- **Pass:** collisions === 1; telemetry.audio.scrape === 0; Δheading < 3° (j = 1.24·1.5, spin ≈ 0.011 rad/s per 998-1000); no camera shake observable.
- **Why:** imp = 1.5 < 1.2? — boundary case of the thump gate (1006): asserts small taps are counted but not punished with shake; pins the threshold behavior.

### B6 — Multi-cone kick & distinct-cone counting
- **Setup:** `car.x=18; car.z=5.2; car.h=Math.PI/2` for cone row (23.4, z∈{5.2,6.4,9.6,10.8} — 570-573).
- **Execute:** full throttle through z=5.2/6.4 pair (`step(0.05)` ×20) → conesHit === 2; reverse out, re-align to z=9.6, second pass → conesHit === 4; then slow (≤ 2.5 m/s) circle back over a kicked cone still near the lane → third contact.
- **Pass:** conesHit === 4 after both passes (first-hit-only counter, 1031); third contact does NOT raise conesHit (only `c.hits++` when `c.vx+c.vz > 2`); no errors; cone count from restart returns to 0 (1291-1295).
- **Why:** `conesHit` feeds HUD/score feel; the double-gate at 1031 (`vx+vz > 2` mixing axes) is a latent mis-count risk.

### B7 — Cone trajectory & resting position (strict pass needs hook §U1)
- **Setup:** single cone (0,9.4); `car.x=-6; car.z=9.4; car.h=Math.PI/2` at 10 m/s.
- **Execute:** `step(0.05)` ×40 (cone travels without further contact).
- **Pass (without hook):** render + screenshot before/after shows the cone displaced ≥ 1.5 m (kick = clamp(10·0.85,1.4,12) + 0.35·car v, 1027-1029; stop distance ≈ kick/2.4); car telemetry unaffected by cone contact.
- **Pass (with hook):** final |x| ≤ 30.95, |z| ≤ 20.95 (1038-1039); **LEAD to verify:** cone may rest *inside* a pillar/parked car — `updateCones` has no static collision (1021-1043); document final position vs pillar grid (x∈{−25,−15,−5,5,15,25}, z∈{−15,−5,5,15}).
- **Why:** kicked cones clipping into solid props is the most visible polish bug class in the garage.

### B8 — Collision combo penalty (mult reset, score retained)
- **Setup:** A7 drift at mult ≥ 2 near the north wall.
- **Execute:** steer into wallN (imp ≈ 2–4), `step(0.1)` ×10.
- **Pass:** collisions +1; telemetry.mult === 1 and driftActive === 0 immediately (comboBreak 1066-1068); score **not reduced** (≥ pre-hit value — no deduction exists anywhere in 1048-1068); combo pill hidden ≤ 0.3 s (1239-1249 path).
- **Why:** the penalty model is combo-loss only — asserting no score deduction pins intended economy; regressions here feel like "the game stole my points".

### B9 — Hit during drift → frozen banner (defect candidate)
- **Setup:** B8 scenario; record DOM `#bannerTxt` text and `#banner` classList before impact.
- **Execute:** impact; then `step(0.1)` ×30 (3 s of non-drift); interleave rAF for HUD ticks.
- **Pass (documents defect):** `#banner` **still has class `show`** 3 s later — `driftEndT` is frozen at 0.9 because its decrement requires `driftActive` at entry (1052, 1057-1063) and `comboBreak` clears `driftActive` without touching it (1066-1068); hide condition `!driftActive && driftEndT <= 0` (1250) can then never fire. Expected-fail → filed as defect.
- **Why:** a permanently stuck "DRIFT +N" banner after any mid-drift crash is the most user-visible HUD bug candidate in the game.

---

## C. Camera / visual

### C1 — Camera clamp at all four walls
- **Setup/Execute:** for each wall: white-box place car 2 m from wall face heading into it, drive to contact, hold throttle 1 s (`step`), then run ~10 rAF frames; read `__game.camera.position`.
- **Pass:** |cam.x| ≤ 30.85 and |cam.z| ≤ 20.85 in all four runs (clamp 1195-1196); camera stays on the room side of every wall face (31.35/21.35); no frame where the wall fills the view (spot screenshot).
- **Why:** the clamp exists precisely because the chase cam goes behind walls (comment 1194); each wall exercises a different axis+sign.

### C2 — Camera while reversing (LEAD: swings toward the front)
- **Setup:** mid-lot, `car.h=Math.PI/2`; reverse-build to ≥ 8 m/s (`press('down')`, `step`), then rAF 1 s.
- **Execute:** sample `camera.position` and car pos; compute dot(camPos−carPos, forward).
- **Pass (functional):** camera never clamped hard against a wall; camLook within 5 m of car. **Measurement (LEAD):** velocity-mix (1175-1179) blends toward −forward when reversing → dot should move toward 0/positive at ≥ 8 m/s; if dot > 0 the camera drives to the car's *front* — decide if intended (classic chase cams stay behind).
- **Why:** reversing is 100% of parking manoeuvres; a front-swinging camera reads as a bug even if "physically consistent".

### C3 — FOV growth with speed
- **Setup:** long east lane.
- **Execute:** at rest (post-start settle) read `camera.fov`; then hold ≥ 15 m/s via press+step and rAF 1.5 s; read again.
- **Pass:** rest fov ∈ [61.5, 62.5] (target 62, 1191; note menu damps toward 55 — C7); speed ≥ 15 → fov ≥ 66 (62 + speed·0.42, damp rate 3); monotonic increase between two speed samples (10 vs 20 m/s).
- **Why:** speed-FOV is the main "fast" feel signal; damp constant 3 (1191) must not be regressed to instant (jarring) or zero (flat).

### C4 — Roll/pitch sign conventions (outward lean)
- **Setup:** three straight/turn passes.
- **Execute:** (i) 12 m/s + full left 1.5 s; (ii) 5→15 m/s full throttle straight; (iii) 20 m/s → full brake 0.5 s; rAF 1 s each; read telemetry.rollDeg/pitchDeg.
- **Pass:** (i) rollDeg ≥ +0.5° (ay>0 → rotation.z>0 raises local +X = left side = leans right/outward; 1115-1117, 932); (ii) pitchDeg ≤ −0.3° (nose up; 1116); (iii) pitchDeg ≥ +0.3° (nose down); all within |roll| ≤ 5.8°, |pitch| ≤ 4.1° (clamps 0.10/0.07 rad, 1115-1116).
- **Why:** a sign flip makes the car lean *into* corners — instantly reads as wrong to anyone who has driven.

### C5 — Shake decay after impact
- **Setup:** B1 impact at ≥ 15 m/s (shakeLevel → ≥ 0.5, 1006).
- **Execute:** sample `camera.position.x` across 10 consecutive rAF frames at t≈0.2 s and again after `step(1.5)`+10 frames (decay 2.4/s → 0, 1159).
- **Pass:** early window frame-to-frame |Δx| variance > 0.005 (jitter term, 1197-1201); late window variance === 0 exactly (random term removed at shakeLevel 0).
- **Why:** shake that never fully decays leaves permanent sub-pixel noise — breaks G1-style pixel stability too.

### C6 — First-frame camera placement / stale-bundle detection
- **Setup:** cache-busted reload of the file:// URL (add `?v=<ts>`); do nothing for 300 ms.
- **Execute:** read telemetry (expect x===−24, z===13 — START, 814) and `camera.position` pre-start; then `startGame()`, one rAF frame, read camera again.
- **Pass:** telemetry.x === −24 on load (a value of −27 would prove a stale bundle — the suspected artifact); after start: camera.position ≈ (car.x − fX·6.3, 2.5, car.z − fZ·6.3) = (−30.3, 2.5, 13) ± 0.05 (snapCamera 1205-1209) and within clamp bounds (1195-1196). Camera at x ≈ −33.3 (old start −6.3, unclamped) = FAIL with diagnosis "stale game.js served".
- **Why:** directly reproduces/discharges the known suspected stale-load artifact and pins snapCamera as the correct first-frame contract.

### C7 — Menu orbit camera & FOV damp to 55
- **Setup:** fresh reload, no start.
- **Execute:** 10 rAF frames over ~2 s; sample `camera.position` and `camera.fov`.
- **Pass:** |camera.position − carPos| ∈ [7.0, 7.4] (orbit radius 7.2, 1169); y ≈ 2.3; fov trending to 55 ± 1 (1171); orbit angle advances ~0.22 rad/s (1168).
- **Why:** menu is the first thing everyone sees; also the only state where the camera intentionally moves without input (relevant to G1 scoping).

---

## D. Audio state machine (all muted; master 0)

**Precondition for all D-tests:** one trusted click/keydown for user activation; `telemetry.audio.ctxState === 'running'` (121 — else `update()` no-ops and gains freeze, false-failing everything).

### D1 — Mute mid-skid
- **Setup:** A7 drift until audio.skid ≥ 0.1 (rAF needed for gain updates).
- **Execute:** `setMuted(true)`; rAF 0.3 s; read telemetry.
- **Pass:** muted === true; audio.master < 0.02 within 0.3 s (setTargetAtTime tc 0.02, 117); audio.skid (internal gain) still ≥ 0.05 — silencing must not gate the *logic* (142-143); localStorage `tgd_muted === '1'`.
- **Why:** master-vs-internal-gain separation is what makes muted QA possible; regression to "mute stops updates" breaks it.

### D2 — Mute mid-collision
- **Setup:** muted, B1 approach at ≥ 10 m/s.
- **Execute:** impact during muted state; `step` + rAF.
- **Pass:** collisions increments; `thump()` path ran without error (145-158 creates nodes → connected to muted master); audio.master stays < 0.02; `__errors` unchanged.
- **Why:** one-shot SFX during mute is the classic "sound comes back wrong" bug source.

### D3 — Unmute restores 0.9
- **Setup:** muted state from D1.
- **Execute:** `setMuted(false)`; rAF 0.3 s.
- **Pass:** audio.master ≥ 0.88 (target 0.9, 117); localStorage `tgd_muted === '0'`; muteBtn `aria-pressed="false"` and icon visibility swapped (1303-1309; icons template.html:205-208).
- **Why:** the unmute restore value is hardcoded — verifying 0.9 (not 1.0/0.5) pins the contract.

### D4 — Mute persistence pre-init across reload
- **Setup:** setMuted(true) → reload page → **before** startGame read telemetry.
- **Pass:** muted === true (constructor reads localStorage, 61); audio.master === null (no ctx yet, 1399); after `startGame()`: master < 0.02 from creation (70: `muted ? 0 : 0.9`); muteBtn rendered off. Then setMuted(false)+reload to restore default-on for hygiene.
- **Why:** mute must hold before any user gesture (the original persistence coverage only checked post-init).

### D5 — Pause fades engine/skid gains
- **Setup:** throttle 2 s → engineGain ≥ 0.2 (target 0.15+th·0.22+…, 129).
- **Execute:** `pauseGame()`; rAF 1 s (frame loop keeps running while paused, 1364-1369); read; `resumeGame()`; rAF 1 s.
- **Pass:** paused: engineGain ≤ 0.02 and skid ≤ 0.01 (running:false branch zeroes targets, 124, 129-131, 134); resumed: engineGain ≥ 0.15 within 1 s (idle signature).
- **Why:** pause-audio bleed is immediately noticeable; also verifies `audio.resume()` on resume (1279).

### D6 — Starter rev ramp 1400↔2600 window
- **Setup:** fresh `startGame()` (starterT = 0.9, 1261).
- **Execute:** sample telemetry.rpm at ~0.3 s and ≥ 1.3 s (rAF frames required — starterT only ticks in `frame()`, 1344-1347).
- **Pass:** rpm ∈ [1400, 2600] at 0.3 s (sine lerp); rpm → 900 ± 150 at ≥ 1.3 s idle; no throttle input during window.
- **Why:** the ramp overrides physics rpm every frame while active — a regression here stalls rpm at idle instantly (kills the "engine start" moment) or fights `updateDrivetrain`.

### D7 — Skid gain follows saturation telemetry (formula check)
- **Setup:** A7 drift held at slipRearDeg 16–30°, speed 8–14 m/s, hand off.
- **Execute:** `step` chunks + rAF 0.4 s (settle tc 0.045); read telemetry.audio.skid + slipRearDeg + speed.
- **Pass:** skid ≈ 0.42 · clamp( max(satR·0.85, satF·0.7) · clamp(speed/7,0,1.2), 0,1 ) (134, 1360) with satR = clamp((|slipR|−0.10)/0.14)·clamp(speed/6,0,1) (929) — assert within ±25%; and skid < 0.03 when driving straight (slip < 6°). Handbrake variant: factor 1.2 (1360).
- **Why:** this is the only way to "hear" the tires in muted CI — the formula binds telemetry to audio 1:1.

### D8 — Gear-shift tick storm leaves no errors (indirect)
- **Setup:** A14 hunt running (shift tick every ~0.85 s, 838 → `audio.shift()` 159-167).
- **Execute:** 20 s of hunt (`step`+rAF interleave); count gear transitions; read `__errors`.
- **Pass:** ≥ 15 shift events; `__errors` length unchanged; no detached-node warnings on console hook (14-15).
- **Why:** each tick allocates 3 transient nodes (162-166); a leak/regression shows up as console spam long before users report it. (One-shot SFX gain itself is unobservable — §U4.)

---

## E. Input / HUD / UI

### E1 — Key repeat flooding
- **Setup:** driving at 10 m/s.
- **Execute:** CDP `Input.dispatchKeyEvent` rawKeyDown/char variants: 40 ArrowDown repeats + 20 ArrowUp repeats within 1 s (auto-repeat pattern), ending keyUp for both.
- **Pass:** `__errors` empty; speed response identical to a single clean press/hold (telemetry equal at t+1 s ± 1%); keys actually released after keyUp (speed decays).
- **Why:** the handler latches booleans (1076-1089); repeat events must be idempotent — a toggle-on-repeat bug is catastrophic and invisible in normal testing.

### E2 — Left+Right simultaneously
- **Setup:** 10 m/s straight.
- **Execute:** CDP down Left, then down Right (both held) 1 s; then keyUp Right (Left still held) 0.5 s.
- **Pass:** both held: steerDeg → 0 ± 0.5 within 1 s (inSteer = 1−1 = 0, 854; return rate 5.4); heading drift ≤ 2°/s; after Right released: steerDeg → +31° ± 2° (steerMax at 10 m/s = lerp(0.62,0.34,10/36), 859-860); no NaN, no steer latch stuck.
- **Why:** opposite-key cancellation is the standard arcade expectation; a `last-key-wins` or sticky-latch regression shows up exactly here.

### E3 — Throttle+brake together
- **Setup:** (i) standstill; (ii) 10 m/s forward.
- **Execute:** (i) CDP hold Up+Down 2 s (or `press` for determinism); (ii) hold both from speed, `step(0.1)` ×15.
- **Pass:** (i) |vLong| ≤ 0.8 — the direction latch flip-flops every substep between branches (871↔872), netting ≈ 0; gear label oscillates ∈ {N,R,1} (1229); no NaN; LEAD note: this up+down overlap is the only reachable path for the reverse-creep force (882) — document whether any net motion develops. (ii) decel ≥ 6 m/s² until vLong < 0.5 (brakeMax 881).
- **Why:** two-pedal inputs exercise the only state machine with per-substep toggling (871-872); it must degrade to "nothing happens", not to jitter or runaway.

### E4 — Touch buttons: synthetic multi-pointer & pointerleave
- **Setup:** metrics override 390×844 → `body.touch` (1104-1107, innerWidth<700; buttons template.html:219-237).
- **Execute:** dispatch synthetic `PointerEvent('pointerdown', {pointerId:1})` on `[data-k=left]` and `{pointerId:2}` on `[data-k=up]` (handlers 1094-1103); verify via step; then `pointerleave` on the up button while "held"; then out-of-order `pointerup`.
- **Pass:** steerDeg > 0 and speed rising with both "down" (independent per-button latches); pointerleave releases up → speed plateaus (1099-1101 binds leave to off); pressed CSS classes track state; `__errors` empty. Note: synthetic = handler-logic path only (trusted multi-touch impossible, §U5).
- **Why:** `pointerleave`-release and per-pointer independence are the two touch behaviors desktop testing never covers.

### E5 — HUD values at speed
- **Setup:** reach ≥ 25 m/s on the long lane (E5 sanity uses ~90-100 km/h realistic in-garage max).
- **Execute:** step to speed, rAF for HUD ticks (score/best update every 3rd tick, 1235-1238); read DOM `#speed`, `#gear`, `#rpmFill` style.width + classList.
- **Pass:** `#speed` textContent === String(telemetry.kmh) (1227-1228); `#gear` matches telemetry.gear incl. 'R'/'N' rules (1229-1231, `.rev` class when reversing per 1231 / template.html:46); rpmFill width ≤ 100% and `.hot` class present iff rpm > 8075 (95% of 8500, 1232-1234; template.html:48-50) — reachable during A14's 1st-gear hunt phase.
- **Why:** HUD is a projection of internal state; any drift between telemetry and DOM (rounding, tick gating) is a visible lie at speed.

### E6 — Combo pill display rules
- **Setup:** A7 drift (slip ≈ 25-30°, speed ≈ 15 → pts ≈ 11-22/s).
- **Execute:** sample DOM `#combo` classList/textContent every 0.2 s through a 6 s drift + 1.5 s after stop.
- **Pass:** hidden while driftActive but runPoints ≤ 30 (gate 1239 — early phase); shows `DRIFT ×1` once runPoints > 30; becomes `DRIFT ×2` after driftTime ≥ 2.2 s (1054) with `.bump` applied ≤ 0.2 s of the change (1242-1245); hides ≤ 1.2 s after drift ends (grace 0.9 + tick).
- **Why:** the pill has three independent gates (driftActive, runPoints>30, mult) — each fails differently and all are player-visible.

### E7 — Score comma formatting >999 + best persistence
- **Setup:** long scripted drift farm (A7 choreography ×N via step chunks) until telemetry.score ≥ 1000.
- **Execute:** read DOM `#score`/`#best`; reload page; read `#best` again pre-start.
- **Pass:** `#score` contains a thousands separator matching `toLocaleString('en-US')` of telemetry.score (fmt, 24; 1236); `#best` equals same format; after reload `#best` persists (localStorage, 1064) and equals pre-reload value.
- **Why:** fmt only exercises its comma branch above 999 — untested, it's the exact code that renders every score the player ever sees.

---

## F. State machine

### F1 — Restart mid-drift (driftEndT not reset — defect candidate)
- **Setup:** A7 drift at mult ≥ 2, banner visible.
- **Execute:** `__game.restart()`; `step(0.1)` ×20 + rAF for HUD.
- **Pass (core):** score 0, mult 1, driftActive false, x/z/headingDeg at START (1281-1302), conesHit 0, collisions 0, toast "RESTARTED" visible ≤ 1.8 s (1301, 1218-1223).
- **Expected-fail (defect):** `#banner` still `.show` — `restart()` resets score/drift flags (1290) but **not `driftEndT`**, so the 1250 hide condition stays unreachable. File as defect (same root as B9).
- **Why:** restart-during-drift is the most common flow in the game; a stuck banner right after restart is trivially reproducible by users.

### F2 — Restart during collision contact
- **Setup:** pin car into wallN with throttle held (overlap active each substep).
- **Execute:** `restart()` while overlapping; then `step(1)` with no input.
- **Pass:** position exactly START, speed 0, collisions 0; after 1 s still at START with collisions 0 (no residual contact since START is 8.3 m from any wall — 814 vs 354-357); keys cleared by pause path irrelevant — verify no phantom throttle.
- **Why:** restart-while-overlapping must not teleport the overlap into the new spawn (positional correction could fling the car if state leaked).

### F3 — Pause during drift → resume continuity
- **Setup:** A7 drift at mult ≥ 2.
- **Execute:** `pauseGame()`; read pause DOM; `resumeGame()`; immediately `press('up'/'left')` again and `step(0.1)` ×10.
- **Pass:** on pause: state 'paused', all keys force-cleared (1269), `#pauseStats` shows "Score N · Best M" (1270); physics frozen (speed identical ±0.01 across the pause); on resume: driftActive still true and mult preserved (updateScore never ran — 1350 only in play); drift can then end naturally (grace) or continue.
- **Why:** pause must be a perfect freeze — score/mult leaking or keys surviving pause are classic "ghost input" bugs.

### F4 — visibilitychange auto-pause (synthetic only)
- **Setup:** driving.
- **Execute:** JS: `Object.defineProperty(document,'hidden',{configurable:true,get:()=>true})` + `dispatchEvent(new Event('visibilitychange'))`; then restore and `resumeGame()`.
- **Pass:** state → 'paused' (1091), keys cleared, pause card shown; restore+resume returns to 'play' with overlay hidden.
- **Why:** the auto-pause protects against background rAF-throttle pileup (dt clamp 0.1 at 1339); the handler is only reachable synthetically in headless (real tab-hide untestable here).

### F5 — startGame double-invoke idempotence
- **Setup:** playing at 10 m/s.
- **Execute:** call `__game.startGame()` a second time mid-run; rAF 0.5 s.
- **Pass:** no exception; state stays 'play'; overlay hidden; **measurement:** starterT reset to 0.9 (1261) so rpm re-ramps 1400-2600 (1344-1347) and camera re-snaps (1264) — LEAD: no idempotence guard on 1258-1265; decide if acceptable (overlay button is unreachable in play, but Enter/programmatic paths hit it).
- **Why:** the only unguarded state transition in the game; today it's benign-but-surprising, tomorrow it's a camera-teleport exploit.

### F6 — Enter starts from menu; no-op in play
- **Setup:** fresh reload (menu).
- **Execute:** CDP trusted keydown Enter; verify; then in play, Enter again.
- **Pass:** menu→'play', overlay hidden, HUD shown (1084, 1258-1265); in play: state unchanged, no restart, `__errors` empty.
- **Why:** Enter-start is the keyboard-only path (1084) and the trusted-input route that also grants audio user activation.

### F7 — R restart guard: menu / play / paused
- **Setup:** three states.
- **Execute:** (i) menu + R; (ii) play + R; (iii) paused + R (CDP trusted).
- **Pass:** (i) state stays 'menu', car untouched (guard 1083); (ii) restart executes (F1 core asserts); (iii) restart executes **and** state becomes 'play' with overlay hidden (1300 resumes from paused) — assert no double-overlay or stuck pause card.
- **Why:** R-in-menu would reset the attract-mode car invisibly; R-in-paused must not leave the pause overlay orphaned.

### F8 — window blur clears keys
- **Setup:** `press('up',true)` while driving.
- **Execute:** `window.dispatchEvent(new Event('blur'))`; `step(0.5)`.
- **Pass:** speed decays (no throttle — 1090 cleared all keys); telemetry.rpm falls toward idle; no key re-latches on next `step`.
- **Why:** blur-clear (1090) is the complement of visibilitychange-pause; if either regresses, alt-tabbing leaves the car flat-out into a wall.

---

## G. Determinism / flicker

### G1 — Extended stationary pixel stability (extends existing flicker test)
- **Setup:** cache-busted reload → `startGame()` → no input → 30 rAF frames settle.
- **Execute:** capture 20 canvas screenshots, 100 ms apart; repeat whole procedure in 'paused' state (pauseGame between captures excluded — pause first, then 10 captures).
- **Pass:** all 20 pixel-identical (0 diff) in both states; `camera.position` bit-identical across consecutive frames when stationary (no shake term, 1197-1201; `lightFlickerSafe`, 326).
- **Why:** any stationary shimmer (smoke/sprite/cone idle code, texture upload, dithering) erodes trust; paused-state coverage is new — paused still renders (1370) and must be equally frozen.

### G2 — Draw-call/geometry/texture stability while driving
- **Setup:** A11-style scripted drive.
- **Execute:** sample `__game.stats()` every `step(0.5)` for 60 s game-time.
- **Pass:** `geoms` and `texs` **exactly constant** across all samples (no per-frame allocation — tail texture swap reuses two textures, 1126-1131); `calls` within [B, B+44] where B = baseline (smoke sprites toggle visible, 44 sprites × own material, 768-777); `tris` within same band's contribution; no growth trend (leak would be monotonic).
- **Why:** the game renders forever in a parked tab; texture/geometry leaks only appear as slow fps decay that no one can attribute.

### G3 — Cross-reload determinism of step() scripts
- **Setup:** scripted timeline T: fixed press/step sequence including a cone kick, executed identically on two fresh reloads.
- **Execute:** record telemetry (x, z, headingDeg, speed, score, rpm, gear) at each of 20 checkpoints on both runs; diff.
- **Pass:** car-state checkpoints **bit-identical** (≤ 1e-9) across reloads — physics chain (852-960) uses no randomness; seeded `srand` (25-26) covers build jitter. **Allowed divergence:** cone resting positions (Math.random vyaw, 1030) and pixel output under rAF (smoke puffs 781-785, audio noise 125/135/137, camera shake 1198-1200).
- **Why:** step()-based CI regression tests are only valid if car determinism is exact; this test certifies the harness's own foundation.

### G4 — Z-fighting probe near floor decals at low camera (white-box)
- **Setup:** park car near ring edge (3,0); white-box set `camera.position`=(2.2, 0.35, 0.5), `camera.lookAt` decal edge (decal y=0.02, 432; stall lines y=0.012, 409; grate y=0.015, 552; skids y=0.016+i·0.0006, 754).
- **Execute:** `render()` ×3 with ±0.005 camera.y jitter; capture screenshots.
- **Pass:** ring/B2 decals fully drawn (no black stripes/missing quads); pixel diff across the 3 renders confined to parallax shift (< small threshold), no flicker at stationary pose; skid marks layer above stall lines where co-located (renderOrder 1 vs 2, 415, 741).
- **Why:** five coplanar-ish decal systems share 0.012–0.021 m of height; `depthWrite:false` + renderOrder (430-432) is the only protection — verify visually once at the worst angle.

---

## H. Robustness

### H1 — Rapid restart spam ×50
- **Execute:** loop 50×: `__game.restart()` with `step(0.1)` interleaved every 5th call; then one clean rAF second.
- **Pass:** `__errors` empty; final telemetry = clean START state; toast timer sane (single toast, hides ≤ 1.8 s — clearTimeout 1221); no fps collapse; cones/skids/smoke all reset (1292-1298).
- **Why:** restart touches every subsystem including timers; spam is what a frustrated player (or a stuck key) actually does.

### H2 — step(10) long-run stability & wall grind
- **Execute:** from START (facing east): `press('up',true)`; single `__game.step(10)`; then 5 more `step(10)` calls throttle held (car grinds against wallE).
- **Pass:** every telemetry field finite; |x| ≤ 30.35, |z| ≤ 20.35 (failsafe 1018-1019); collisions bounded ≈ ≤ 6 per 10 s per wall id (350 ms cooldown, 1003); `__errors` empty; single step(10) wall-clock < 2 s (harness budget); reverse variant: `press('down')` 3×step(10) — speed may exceed 30 m/s (documents A13 no-governor LEAD safely inside bounds).
- **Why:** step(10) is the CI workhorse; it must never diverge, and the wall-grind loop exercises sign-flip resistance every substep (891).

### H3 — Resize during play incl. touch-mode toggle
- **Execute:** while driving: metrics 390×844 → step+rAF → 1920×1080 → 500×900; read telemetry.viewport/touchMode, `camera.aspect`, `__game.stats()` each time.
- **Pass:** viewport matches override (1403); touchMode true iff width < 700 (1105) — toggles on every transition; camera.aspect === w/h ± 1e-6 (50-51); stats stable; render succeeds; no errors.
- **Why:** `checkTouchMode` rides the resize handler (52) — a missed toggle leaves desktop users with touch buttons or touch users with none.

### H4 — devicePixelRatio clamp at 2
- **Execute:** metrics override deviceScaleFactor 3 → reload → read `__game.renderer.getPixelRatio()` and canvas.width/rect ratio; then scale factor 1 → reload.
- **Pass:** ratio === 2 under dpr 3 (`Math.min(dpr,2)`, 37); backing store = cssSize × 2; ratio === 1 under dpr 1; fps sane in both.
- **Why:** the clamp is a 4K/retina fps guard; unclamped, headroom dies on hi-dpi laptops exactly when particles/skids are busiest.

---

## Known-lead findings the matrix is built to confirm (summary)

1. **Gear hunt** (A14): 1↔2 oscillation for all speeds < ~14.8 m/s — `shiftDown 3600` vs 2nd-gear wheel rpm (810, 831-841).
2. **Frozen drift banner** (B9, F1): `driftEndT` never decremented after `comboBreak`/`restart` (1052, 1057-1063, 1066-1068, 1250; restart misses it at 1290).
3. **Dead forward limiter** (A13): rpm can't sustain > 8300 before upshift (837-838); the 8500 cut (849) only ever fires in reverse.
4. **No reverse governor** (A13, H2): computed reverse equilibrium ≈ 65 m/s (829, 844-851, 885).
5. **Near-zero collision spin** (B3): spin impulse ≈ 0.04 rad/s at realistic impact speeds (998-1000).
6. **No lift-off oversteer** (A8): engine braking ≤ ~77 N (879) and throttle-off *raises* rear capacity via the ellipse (916).
7. **Camera front-swing in fast reverse** (C2): velocity mix (1175-1179).
8. **Reverse-creep dead code** (E3): 882 reachable only in the up+down overlap.
9. **Cone clipping** (B7): kicked cones collide with nothing static (1021-1043).

## Not testable with the current QA API — minimal hooks needed

- **U1 — Cone dynamic state.** `cones[]` (x, z, vx, vz, yaw, hits, home) is module-internal (325, 580). Today only unnamed `scene` traversal (fragile, geometry-shaped). **Hook:** expose `cones` on `window.__game` (one line at 1421). Unblocks strict B6/B7.
- **U2 — shakeLevel / scrapeLevel raw values.** Module-internal (963, 1159); only inferable via rAF camera jitter or audio gains. **Hook:** add to `telemetry()` (1375-1405). Unblocks B5/C5 without frame timing sensitivity.
- **U3 — Drift internals (`runPoints`, `driftEndT`, `driftTime`).** Needed to pin the B9/F1 banner defect and E6's 30-pt gate; `#bannerTxt` text is the only proxy. **Hook:** add to `telemetry()`. Unblocks B9/F1/E6 exact-cause assertions.
- **U4 — One-shot SFX verification (`thump`, `shift`).** Transient nodes, nothing persists (145-167). **Hook:** push `{name, t, strength}` to an `audio.events` ring buffer. Unblocks D2/D8 positive assertions (currently no-error-only).
- **U5 — Trusted simultaneous multi-touch.** CDP mouse is single-pointer; touch buttons need ≥ 2 concurrent pointers (E4). **Hook:** harness support for `Input.dispatchTouchEvent` (or accept synthetic-only coverage, as labelled in E4).
- **U6 — Suspension loads (`FzF`/`FzR`) and yaw rate `w`.** Loads are invisible in telemetry (897-901); `w` only derivable from noisy heading deltas. **Hook:** add `FzF, FzR, w` to `telemetry()`. Unblocks A9's weight-transfer claim directly instead of inferentially.

## Appendix — computed constants used in pass criteria (all derived from cited lines)

- Wheel rpm = v·0.51317·(gearRatio·4.1)·60. Upshift (8300): 1→2 @ 2.04 m/s, 2→3 @ 34.1, 3→4 @ 48.7, 4→5 @ 65.7 (out of garage), 5→6 @ ~83. Downshift (<3600) to 1st for all v < 14.8 m/s in 2nd → hunt band (2.0, 14.8).
- Restitution 0.24 (992); tangential scrub 0.09 (997); spin gain `cross·j·0.16/Iz·60` clamp ±1.4 (998-1000); impact cooldown 350 ms (1003); thump gate imp > 1.2 (1006).
- Handbrake dead-zone |vLong| ≤ 0.4 (904); hb force 5200 N; capR ×0.3 (917); sustain ×1.07 (918).
- satR = clamp((|slipR|−0.10)/0.14)·clamp(speed/6,0,1) (929); skid gain = 0.42·clamp(max(satR·(hand?1.2:0.85), satF·0.7)·clamp(speed/7,0,1.2),0,1) (134, 1360).
- Drift gate speed>6.5 & slipDeg>10 & !reverse (1050); mult = min(5, 1+⌊driftTime/2.2⌋) (1054); pts/s = (slipDeg·0.32+4)·speed·0.055·mult (1055); grace 0.9 s (1052); pill gate runPoints>30 (1239).
- Camera: back 6.3+speed·0.055, height 2.5+speed·0.012 (1180-1181); fov 62+clamp(speed,0,42)·0.42 (1191); clamp ±30.85/±20.85 (1195-1196); car failsafe ±30.35/±20.35 (1018-1019); cone clamp ±30.95/±20.95 (1038-1039); snap offset 6.3 (1207).
- Starter ramp rpm = lerp(1400,2600,sin(t̂·π)) over 0.9 s (1344-1347); rpm clamp ceiling 8700 (834); idle floor 900 + throttle·2600 below 4 m/s (833).
- Cone kick = clamp(speed·0.85, 1.4, 12) + 0.35·car v (1027-1029); decay exp(−2.4t) → stop distance ≈ kick/2.4; first-hit-only counting with `vx+vz > 2` re-hit gate (1031).
- Roll = clamp(ay·0.038, ±0.10) → outward lean sign; pitch = clamp(−ax·0.032, ±0.07) (1115-1116); shake decay 2.4/s (1159).
- Reverse wheel-rpm = v·439 → rpm 8500 at 19.4 m/s, clamp 8700; no shifts while reversing (836).
