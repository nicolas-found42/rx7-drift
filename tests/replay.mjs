// Playwright installs this in the page before loading the game.
export function installReplayClock() {
  const tick = 1000 / 120;
  let now = performance.now();
  let nextFrame;
  performance.now = () => now;
  window.requestAnimationFrame = (callback) => {
    nextFrame = callback;
    return 1;
  };

  function frame(ticks = 0) {
    now += ticks * tick;
    const callback = nextFrame;
    nextFrame = undefined;
    callback?.(now);
  }

  function drive(
    ticks,
    { throttle, steer, handbrake, brake } = {},
    cadence = 2,
  ) {
    for (const [code, held] of [
      ["KeyW", throttle],
      ["KeyA", steer > 0],
      ["KeyD", steer < 0],
      ["Space", handbrake],
      ["KeyS", brake],
    ]) {
      window.dispatchEvent(
        new KeyboardEvent(held ? "keydown" : "keyup", { code }),
      );
    }
    for (let start = 0; start < ticks; start += cadence) {
      frame(Math.min(cadence, ticks - start));
    }
  }

  window.garageReplay = { frame, drive };
}
