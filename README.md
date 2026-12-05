# After Hours

[Play After Hours](index.html) by opening `index.html` in a browser. The game runs offline from this file. Choose **Practice Corner** for a marked drift exercise, or **Enter the Garage** for free driving.

Use **WASD** or the **arrow keys** to drive, **Space** for the handbrake, **C** to change camera, **R** to restart, and **Esc** to pause. Drag the chase camera to look around the car. Touch controls appear on phones.

To turn off single-letter shortcuts, open **Driving tips and controls** from the pause screen. The arrow keys, **Space**, and the on-screen buttons still work.

[Historical build comparison](docs/drift-game-comparison.md) · [After Hours verification and test commands](docs/after-hours-next.md)

## Develop

Edit the TypeScript game modules, HTML template, and styles in [src](src). The build compiles the game and inlines it with the styles and pinned Three.js runtime into the standalone `index.html` players open offline.

Use Node.js 22.18 or later on the 22.x line, or Node.js 24 or later.

```sh
npm ci
npm run build
npm run lint
npm run build:check
```

Run `npm run build` after editing the source and include the regenerated `index.html` with your changes. `npm run build:check` checks the TypeScript and verifies that the checked-in artifact matches the source.
