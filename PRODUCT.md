# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

After Hours serves first-time players learning to control a drift and returning drift-game players trying to beat their personal best. Banking a first clean drift is the first milestone for both groups.

## Product Purpose

After Hours is a 3D browser drifting game. Players learn to start a slide, catch it with countersteer, and regain control on the exit. Once they can repeat a clean drift, they can chain slides and improve their free-session score.

## Positioning

The scoring loop rewards the full maneuver. A slide builds pending points, and a controlled forward exit banks them. Contact or loss of control clears pending points. Points already banked survive contact.

## Operating Context

- **Practice Corner** is an optional, restartable drill with a marked turn-in, a slide zone, an exit, and feedback on each stage. Its score is separate from the free-session personal best.
- **Enter the Garage** opens free driving. Players can restart, pause, mute sound, and switch between Chase, Wide, and Bonnet cameras. Dragging either chase view lets players look around the car.
- The current game opens directly from `index.html`. The engine, scene assets, and synthesized audio are bundled in the file. The free-session personal best is stored in the browser.

## Capabilities and Constraints

- Preserve offline play, keyboard and touch input, and scoring that requires a controlled exit. The current single-file distribution is an implementation choice.
- Keyboard players can drive with WASD or the arrows and use Space for the handbrake. Touch players use on-screen steering and pedal controls, including simultaneous steering and throttle.
- The current build requires WebGL and offers a reload action when graphics initialization or the rendering context fails.

## Brand Commitments

The current title is After Hours. The game presents itself as an independent fan-made tribute. The red Mazda RX-7 FD3S and Shuto Parking garage are the current car and setting. Future car and setting choices are open.

## Evidence on Hand

- The [playable build](index.html) and [README](README.md) show the current game and player controls.
- The [verification notes](docs/after-hours-next.md) and [browser and simulation tests](tests/after-hours.mjs) cover clean banking, loss of pending points after contact, practice outcomes, and keyboard and touch controls.

## Product Principles

1. Make the first clean drift a repeatable skill. Give players a marked corner, feedback on the attempt, and a quick restart.
2. Make the score reflect control. Keep pending points, a successful bank, and a lost chain distinguishable during play.
3. Give returning players room to improve. Keep the lesson optional and the free-session personal best independent of practice.
4. Keep practice and free driving playable offline with keyboard and touch.
