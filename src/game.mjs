import { GarageAudio } from "./audio.mjs";
import { DriftPhysics } from "./physics.mjs";
import {
  CornerLesson,
  DriftChain,
  LINK_SECONDS,
  practiceCourse,
} from "./rules.mjs";
import { createGarageScene, WIDTH, LENGTH } from "./scene.mjs";

const THREE = globalThis.THREE;
const FIXED_STEP = 1 / 120;
const spawn = { x: -15, z: -27, heading: 0 };

const $ = (id) => document.getElementById(id),
  clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const view = $("view"),
  modal = $("modal"),
  welcome = $("welcome");
const background = [document.querySelector(".tools"), $("touch"), view];
let garageFailed = false;
function fail(title, message) {
  garageFailed = true;
  for (const area of [...background, welcome, modal]) area.inert = true;
  $("error").style.display = "block";
  $("errorTitle").textContent = title;
  $("errorText").textContent = message;
  $("reload").focus({ preventScroll: true });
}
$("reload").addEventListener("click", () => location.reload());
try {
  const {
    renderer,
    scene,
    camera,
    obstacles,
    practicePaint,
    car,
    contact,
    headPool,
    sun,
    reflection,
    effects,
  } = createGarageScene(THREE, view);
  const physics = new DriftPhysics(spawn);
  const sound = new GarageAudio();
  const chain = new DriftChain(),
    lesson = new CornerLesson();
  const neutral = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  const keys = new Set(),
    touch = new Map();
  const driveKeys = new Set([
    "KeyW",
    "ArrowUp",
    "KeyS",
    "ArrowDown",
    "KeyA",
    "ArrowLeft",
    "KeyD",
    "ArrowRight",
    "Space",
  ]);
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let sceneDirty = true,
    hudDirty = true;
  let running = false,
    paused = false,
    muted = false,
    cameraMode = 0,
    mode = "free";
  let sessionScore = 0,
    best = 0,
    toastUntil = 0,
    recentBank = null,
    elapsed = 0;
  let currentInput = neutral,
    focusBeforePause = null;
  let orbit = null,
    orbitYaw = 0;
  let camHeading = spawn.heading;
  const camPosition = new THREE.Vector3(),
    camTarget = new THREE.Vector3();

  try {
    const storedBest = Number(localStorage.getItem("after-hours-best-v1"));
    best = Number.isSafeInteger(storedBest) && storedBest > 0 ? storedBest : 0;
    muted = localStorage.getItem("after-hours-muted-v1") === "1";
  } catch (error) {}
  sound.setMuted(muted);

  function clearInput() {
    keys.clear();
    touch.clear();
    currentInput = neutral;
    document
      .querySelectorAll(".touch-button.held")
      .forEach((button) => button.classList.remove("held"));
  }
  function toast(text, seconds = 2) {
    $("toast").textContent = text;
    toastUntil = performance.now() + seconds * 1000;
    $("toast").style.opacity = "1";
  }
  function muteUI() {
    $("soundLabel").textContent = muted ? "MUTED" : "SOUND ON";
    $("mute").setAttribute("aria-pressed", String(muted));
    $("mute").setAttribute("aria-label", muted ? "Unmute sound" : "Mute sound");
    $("soundIcon")
      .querySelector(".waves")
      .setAttribute(
        "d",
        muted ? "M17 9l5 6M22 9l-5 6" : "M16 8c3 2 3 6 0 8M18 5c5 4 5 10 0 14",
      );
  }
  muteUI();
  function toggleMute() {
    muted = !muted;
    sound.setMuted(muted);
    if (running && !paused) void sound.start();
    try {
      localStorage.setItem("after-hours-muted-v1", muted ? "1" : "0");
    } catch (error) {}
    muteUI();
  }
  function viewState() {
    sceneDirty = hudDirty = true;
    sound.setPaused(!running || paused);
    practicePaint.visible = mode === "practice";
    welcome.classList.toggle("hidden", running || paused);
    modal.classList.toggle("hidden", !paused);
    for (const area of background) area.inert = paused || !running;
    view.classList.toggle(
      "orbit-ready",
      running && !paused && cameraMode !== 2,
    );
  }
  function setMode(next) {
    mode = next;
    document.body.classList.toggle("practice", next === "practice");
    $("lessonStatus").classList.toggle("hidden", next !== "practice");
    $("modeLabel").textContent =
      next === "practice" ? "B2 / PRACTICE CORNER" : "B2 / FREE SESSION";
    $("scoreLabel").textContent =
      next === "practice" ? "PRACTICE SCORE" : "SESSION SCORE";
    $("switchMode").textContent =
      next === "practice" ? "FREE SESSION" : "PRACTICE CORNER";
  }
  function begin(next = "free") {
    if (garageFailed || (running && !paused && mode === next)) return;
    const changedMode = mode !== next;
    setMode(next);
    running = true;
    paused = false;
    focusBeforePause = null;
    if (changedMode) resetSession();
    clearInput();
    viewState();
    view.focus({ preventScroll: true });
    sound.start().then((ok) => {
      if (!ok && running && !paused)
        toast("SOUND UNAVAILABLE · DRIVING IS READY");
    });
    lastTime = performance.now();
    if (mode === "free") {
      toast(
        matchMedia("(pointer:coarse),(max-width:850px)").matches
          ? "TURN IN · TAP E-BRAKE · COUNTERSTEER"
          : "TURN IN · TAP SPACE · COUNTERSTEER",
        3.5,
      );
    }
  }
  function pause(show) {
    if (garageFailed || paused === show) return;
    if (show) focusBeforePause = document.activeElement;
    paused = show;
    clearInput();
    endOrbit(true);
    viewState();
    if (show) $("resume").focus({ preventScroll: true });
    else {
      if (running) void sound.start();
      const restore = focusBeforePause;
      const destination =
        restore &&
        restore !== document.body &&
        !restore.closest("[inert], .hidden")
          ? restore
          : running
            ? view
            : $("start");
      destination.focus({ preventScroll: true });
      focusBeforePause = null;
    }
    lastTime = performance.now();
  }
  function resetSession() {
    physics.reset(spawn);
    chain.reset();
    lesson.reset();
    sessionScore = elapsed = accumulator = wheelAngle = 0;
    recentBank = null;
    sceneDirty = hudDirty = true;
    $("chain").style.opacity = "0";
    $("chainValue").textContent = "0";
    $("multiplier").textContent = "";
    $("chainBar").style.width = "0%";
    $("toast").style.opacity = "0";
    toastUntil = 0;
    effects.reset();
    clearInput();
    endOrbit(true);
    camHeading = spawn.heading;
    cameraSnap = true;
    paintLesson();
  }
  function restart() {
    resetSession();
    if (paused) pause(false);
    if (mode === "free") toast("SESSION RESTARTED");
  }
  function cycleCamera() {
    cameraMode = (cameraMode + 1) % 3;
    endOrbit(true);
    cameraSnap = true;
    viewState();
    toast(["CHASE CAMERA", "WIDE CAMERA", "BONNET CAMERA"][cameraMode], 1.5);
  }
  $("start").addEventListener("click", () => begin("free"));
  $("practiceStart").addEventListener("click", () => begin("practice"));
  $("switchMode").addEventListener("click", () =>
    begin(mode === "free" ? "practice" : "free"),
  );
  $("mute").addEventListener("click", toggleMute);
  $("restart").addEventListener("click", restart);
  $("camera").addEventListener("click", cycleCamera);
  $("help").addEventListener("click", () => pause(true));
  $("closeModal").addEventListener("click", () => pause(false));
  $("resume").addEventListener("click", () =>
    running ? pause(false) : begin(),
  );
  view.tabIndex = -1;
  viewState();

  addEventListener("keydown", (event) => {
    if (garageFailed) return;
    const code = event.code;
    if (code === "Tab" && paused) {
      const buttons = [...modal.querySelectorAll("button")];
      const index = buttons.indexOf(document.activeElement);
      if (
        index < 0 ||
        (event.shiftKey ? index === 0 : index === buttons.length - 1)
      ) {
        event.preventDefault();
        buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
      }
      return;
    }
    if (code === "Escape") {
      if (!event.repeat) pause(!paused);
      return;
    }
    const button = event.target.closest?.(
      "button, a[href], input, select, textarea",
    );
    if (button && (code === "Space" || code === "Enter")) return;
    if (code === "Enter" && !running && !paused && !event.repeat) {
      begin();
      return;
    }
    if (!running || paused) return;
    if (driveKeys.has(code)) {
      event.preventDefault();
      if (!event.repeat) keys.add(code);
      return;
    }
    if (event.repeat) return;
    if (code === "KeyM") toggleMute();
    if (code === "KeyR") restart();
    if (code === "KeyC") cycleCamera();
  });
  addEventListener("keyup", (event) => keys.delete(event.code));
  for (const button of document.querySelectorAll("[data-control]")) {
    button.addEventListener("pointerdown", (event) => {
      if (!running || paused || event.button !== 0) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      touch.set(event.pointerId, button);
      button.classList.add("held");
    });
    const release = (event) => {
      touch.delete(event.pointerId);
      if (![...touch.values()].includes(button))
        button.classList.remove("held");
    };
    for (const action of ["pointerup", "pointercancel", "lostpointercapture"])
      button.addEventListener(action, release);
  }
  function suspendDriving() {
    clearInput();
    if (running && !paused) pause(true);
  }
  addEventListener("blur", suspendDriving);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) suspendDriving();
  });
  function input() {
    const action = (name, ...codes) =>
      Number(
        codes.some((code) => keys.has(code)) ||
          [...touch.values()].some((button) => button.dataset.control === name),
      );
    return {
      throttle: action("throttle", "KeyW", "ArrowUp"),
      brake: action("brake", "KeyS", "ArrowDown"),
      steer:
        action("left", "KeyA", "ArrowLeft") -
        action("right", "KeyD", "ArrowRight"),
      handbrake: !!action("handbrake", "Space"),
    };
  }

  function endOrbit(reset = false) {
    const id = orbit?.id;
    orbit = null;
    view.classList.remove("orbit-drag");
    if (id != null && view.hasPointerCapture(id))
      view.releasePointerCapture(id);
    if (reset || reducedMotion.matches) orbitYaw = 0;
  }
  view.addEventListener("pointerdown", (event) => {
    if (
      !running ||
      paused ||
      cameraMode === 2 ||
      orbit ||
      event.button !== 0 ||
      event.pointerType !== "mouse"
    )
      return;
    view.setPointerCapture(event.pointerId);
    orbit = { id: event.pointerId, x: event.clientX, yaw: orbitYaw };
    view.classList.add("orbit-drag");
  });
  view.addEventListener("pointermove", (event) => {
    if (orbit?.id === event.pointerId)
      orbitYaw = clamp(
        orbit.yaw + (orbit.x - event.clientX) * 0.009,
        -Math.PI,
        Math.PI,
      );
  });
  for (const action of ["pointerup", "pointercancel", "lostpointercapture"]) {
    view.addEventListener(action, (event) => {
      if (orbit?.id === event.pointerId) endOrbit();
    });
  }

  const lessonCopy = {
    entry: "Approach the turn-in line at about 30 km/h.",
    slide: "Turn right into the marked zone and tap the handbrake.",
    exit: "Countersteer and roll through the green exit.",
    complete: "Corner complete. Restart to practice again.",
    "missed-entry": "Turn-in line missed. Restart to retry.",
    "missed-slide": "Slide zone missed. Restart to retry.",
    "missed-exit": "Grip exit missed. Restart to retry.",
    contact: "Contact. Restart for a clean run.",
  };
  function paintLesson() {
    const element = $("lessonStatus");
    if (element.textContent !== lessonCopy[lesson.stage])
      element.textContent = lessonCopy[lesson.stage];
  }
  function paintChain(now) {
    const { points, multiplier, grace, scoring } = chain;
    const bank = recentBank && now < recentBank.until ? recentBank.points : 0;
    const displayBank = bank && points === 0;
    const visible = displayBank || points > 0;
    $("chain").style.opacity = visible ? "1" : "0";
    if (!visible) return;
    $("chainLabel").textContent = displayBank
      ? "CLEAN EXIT · BANKED"
      : scoring
        ? "SCORING DRIFT"
        : "RECOVER TO BANK";
    $("chainValue").textContent = displayBank
      ? "+" + bank.toLocaleString()
      : Math.floor(points).toLocaleString();
    $("multiplier").textContent = displayBank
      ? ""
      : "×" + multiplier.toFixed(1);
    $("chainBar").style.width = Math.max(0, (grace / LINK_SECONDS) * 100) + "%";
  }
  function stepSession(controls, now) {
    const dt = FIXED_STEP;
    physics.update(dt, controls, obstacles);
    chain.step(dt, physics, controls.handbrake);
    if (chain.banked) {
      sessionScore += chain.banked;
      recentBank = { points: chain.banked, until: now + 1300 };
      if (mode === "free" && sessionScore > best) {
        best = sessionScore;
        try {
          localStorage.setItem("after-hours-best-v1", String(best));
        } catch (error) {}
      }
    }
    if (chain.event === "contact" || chain.event === "contact-lost") {
      recentBank = null;
      toast(
        chain.event === "contact-lost" ? "CONTACT · CHAIN LOST" : "CONTACT",
        1.4,
      );
    }
    if (
      chain.event === "uncontrolled-lost" ||
      chain.event === "unsettled" ||
      chain.event === "too-short"
    ) {
      recentBank = null;
      toast(
        chain.event === "too-short"
          ? "SLIDE TOO SHORT"
          : "EXIT UNSETTLED · CHAIN LOST",
        1.4,
      );
    }
    if (mode === "practice") lesson.step(physics, chain);
    effects.step(dt, physics);
    wheelAngle += (physics.forwardSpeed / 0.322) * dt;
    elapsed += dt;
    simSteps++;
  }

  let cameraSnap = true,
    wheelAngle = 0;
  const desired = new THREE.Vector3(),
    target = new THREE.Vector3();
  function cameraCollision(from, to) {
    let length = 1;
    for (const o of obstacles) {
      if (o.height < 1.8) continue;
      const dx = to.x - from.x,
        dz = to.z - from.z;
      let tmin = 0,
        tmax = 1;
      for (const axis of ["x", "z"]) {
        const d = axis === "x" ? dx : dz,
          f = from[axis],
          min = o[axis] - (axis === "x" ? o.hx : o.hz) - 0.4,
          max = o[axis] + (axis === "x" ? o.hx : o.hz) + 0.4;
        if (Math.abs(d) < 1e-7) {
          if (f < min || f > max) {
            tmin = 2;
            break;
          }
        } else {
          let a = (min - f) / d,
            b = (max - f) / d;
          if (a > b) [a, b] = [b, a];
          tmin = Math.max(tmin, a);
          tmax = Math.min(tmax, b);
        }
      }
      if (tmin <= tmax && tmin > 0 && tmin < length)
        length = Math.max(0.2, tmin - 0.035);
    }
    to.lerpVectors(from, to, length);
    to.x = clamp(to.x, -36.9, 36.9);
    to.z = clamp(to.z, -44.9, 44.9);
  }
  function updateVisuals(dt) {
    car.group.position.set(physics.x, 0, physics.z);
    car.group.rotation.y = physics.heading;
    car.body.rotation.z = physics.roll;
    car.body.rotation.x = physics.pitch;
    for (const f of car.frontWheels) f.rotation.y = physics.steering;
    for (const w of car.wheels) w.rotation.x = wheelAngle;
    if (car.tailLights.length)
      car.tailLights[0].material.emissiveIntensity = currentInput.brake
        ? 2.0
        : 0.32;
    contact.position.set(physics.x, 0.016, physics.z);
    contact.rotation.z = physics.heading;
    const sn = Math.sin(physics.heading),
      cs = Math.cos(physics.heading);
    headPool.position.set(physics.x + sn * 6.1, 0.019, physics.z + cs * 6.1);
    headPool.rotation.z = physics.heading;
    const snapThisFrame = cameraSnap;
    let hd = Math.atan2(
      Math.sin(physics.heading - camHeading),
      Math.cos(physics.heading - camHeading),
    );
    camHeading += hd * (1 - Math.exp(-dt * (cameraMode === 2 ? 18 : 4.7)));
    if (cameraSnap) camHeading = physics.heading;
    if (!orbit) orbitYaw *= Math.exp(-dt * 5);
    const cameraHeading = camHeading + orbitYaw;
    const s = Math.sin(cameraHeading),
      c = Math.cos(cameraHeading),
      speed = physics.speed;
    if (cameraMode === 2) {
      desired.set(physics.x + sn * 1.15, 1.12, physics.z + cs * 1.15);
      target.set(physics.x + sn * 13, 1.07, physics.z + cs * 13);
    } else {
      let distance = cameraMode === 1 ? 10.2 : 7.4;
      desired.set(
        physics.x - s * distance + c * 0.65,
        cameraMode === 1 ? 4.7 : 3.15,
        physics.z - c * distance - s * 0.65,
      );
      const lead =
        (2.7 + speed * 0.07) * (1 - Math.min(1, Math.abs(orbitYaw) * 2));
      target.set(physics.x + sn * lead, 0.9, physics.z + cs * lead);
      cameraCollision(new THREE.Vector3(physics.x, 1.2, physics.z), desired);
    }
    if (cameraSnap) {
      camPosition.copy(desired);
      camTarget.copy(target);
      cameraSnap = false;
    } else {
      camPosition.lerp(desired, 1 - Math.exp(-dt * 11));
      camTarget.lerp(target, 1 - Math.exp(-dt * 15));
    }
    camera.position.copy(camPosition);
    camera.lookAt(camTarget);
    const wantFov =
      (innerWidth < 600 ? 70 : 59) +
      (cameraMode === 2 ? 6 : 0) +
      Math.min(5, speed * 0.15);
    camera.fov = snapThisFrame
      ? wantFov
      : camera.fov + (wantFov - camera.fov) * (1 - Math.exp(-dt * 3));
    camera.updateProjectionMatrix();
    // Texel-sized shadow following avoids subpixel crawling across the concrete.
    const snapX = Math.round(physics.x * 32) / 32,
      snapZ = Math.round(physics.z * 32) / 32;
    sun.position.set(snapX - 14, 24, snapZ - 10);
    sun.target.position.set(snapX, 0, snapZ);
  }
  const mg = $("map").getContext("2d");
  function drawMap() {
    mg.clearRect(0, 0, 260, 266);
    mg.save();
    mg.translate(130, 133);
    // World +Z points toward the top of the map. Use one projection for the
    // course, obstacles and the moving car.
    mg.scale(-2.6, -2.6);
    mg.strokeStyle = "#a3b3b155";
    mg.lineWidth = 0.7;
    mg.strokeRect(-WIDTH / 2, -LENGTH / 2, WIDTH, LENGTH);
    mg.fillStyle = "#91a4a526";
    mg.fillRect(-5.5, -14.7, 11, 29.4);
    mg.strokeStyle = "#bac7b94d";
    mg.setLineDash([1.8, 2.3]);
    mg.beginPath();
    mg.moveTo(-16, -31);
    mg.lineTo(-16, 31);
    mg.quadraticCurveTo(0, 40, 16, 31);
    mg.lineTo(16, -31);
    mg.quadraticCurveTo(0, -40, -16, -31);
    mg.stroke();
    mg.setLineDash([]);
    if (mode === "practice") {
      const { entry, slide, exit } = practiceCourse;
      mg.fillStyle = "#f9c46655";
      mg.fillRect(
        slide.minX,
        slide.minZ,
        slide.maxX - slide.minX,
        slide.maxZ - slide.minZ,
      );
      for (const [gate, color] of [
        [entry, "#ffe1a4"],
        [exit, "#d7f796"],
      ]) {
        mg.fillStyle = color;
        mg.fillRect(gate.minX, gate.z - 0.5, gate.maxX - gate.minX, 1);
      }
    }
    mg.fillStyle = "#bdc6bf99";
    for (const o of obstacles) {
      if (o.type === "column") mg.fillRect(o.x - 0.9, o.z - 0.9, 1.8, 1.8);
    }
    mg.translate(physics.x, physics.z);
    mg.rotate(-physics.heading);
    mg.fillStyle = "#ff694e";
    mg.shadowColor = "#ff694e";
    mg.shadowBlur = 5;
    mg.beginPath();
    mg.moveTo(0, 3.3);
    mg.lineTo(-2.3, -2.5);
    mg.lineTo(0, -1.6);
    mg.lineTo(2.3, -2.5);
    mg.closePath();
    mg.fill();
    mg.restore();
  }
  let hudClock = 0;
  function hud(dt, now) {
    if (toastUntil && now >= toastUntil) {
      $("toast").style.opacity = "0";
      toastUntil = 0;
    }
    hudClock += dt;
    if (!hudDirty && (paused || !running || hudClock < 0.05)) return;
    hudClock = 0;
    hudDirty = false;
    $("speed").textContent = String(Math.round(physics.speed * 3.6)).padStart(
      3,
      "0",
    );
    $("gear").textContent =
      physics.speed < 0.45 && !currentInput.throttle
        ? "N"
        : physics.forwardSpeed < -0.25
          ? "R"
          : physics.gear;
    $("slip").textContent =
      String(
        Math.round((Math.abs(physics.slipAngle) * 180) / Math.PI),
      ).padStart(2, "0") + "°";
    $("gripLabel").textContent = chain.scoring
      ? "SCORING"
      : chain.recovering
        ? "RECOVER"
        : physics.skid > 0.22
          ? "SLIDE"
          : "GRIP";
    $("gripLabel").style.color = physics.skid > 0.22 ? "#d7f796" : "#9eafb5";
    $("tachValue").style.strokeDashoffset = String(
      289 * (1 - clamp((physics.rpm - 800) / 7600, 0, 1)),
    );
    $("score").textContent = String(sessionScore).padStart(6, "0");
    $("best").textContent = String(best).padStart(6, "0");
    drawMap();
  }
  let lastTime = performance.now(),
    accumulator = 0,
    frames = 0,
    simSteps = 0,
    frameTimes = [];
  function animate(now) {
    if (garageFailed) return;
    requestAnimationFrame(animate);
    const rawDt = Math.max(0, (now - lastTime) / 1000),
      dt = Math.min(0.075, rawDt);
    lastTime = now;
    frames++;
    frameTimes.push(rawDt);
    if (frameTimes.length > 120) frameTimes.shift();
    const driving = running && !paused;
    currentInput = driving ? input() : neutral;
    if (driving) {
      accumulator += dt;
      while (accumulator + 1e-9 >= FIXED_STEP) {
        stepSession(currentInput, now);
        accumulator = Math.max(0, accumulator - FIXED_STEP);
      }
    } else {
      accumulator = 0;
    }

    sound.update(dt, physics, currentInput);
    if (driving || hudDirty || (recentBank && now >= recentBank.until)) {
      if (recentBank && now >= recentBank.until) recentBank = null;
      if (mode === "practice") paintLesson();
      paintChain(now);
    }
    hud(dt, now);
    if (driving || sceneDirty) {
      updateVisuals(driving ? dt : 0);
      effects.flush();
      reflection.render();
      sceneDirty = false;
    }
  }
  function resize() {
    if (garageFailed) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    reflection.resize(innerWidth, innerHeight);
    effects.resize(innerHeight);
    sceneDirty = hudDirty = true;
    cameraSnap = true;
  }
  addEventListener("resize", resize);
  resize();
  updateVisuals(0);
  hud(0, performance.now());
  view.addEventListener("webglcontextlost", () => {
    pause(true);
    fail(
      "Graphics were interrupted.",
      "Reload to reopen the garage. Your saved personal best will still be available.",
    );
  });
  // Regression probes use the same keyboard and animation loop as the game.
  window.__garage = {
    ready: true,
    physics,
    scene,
    camera,
    renderer,
    obstacles,
    sound,
    get state() {
      return {
        running,
        paused,
        muted,
        cameraMode,
        orbitYaw,
        mode,
        lesson: lesson.stage,
        sessionScore,
        best,
        chain: chain.points,
        scoring: chain.scoring,
        recovering: chain.recovering,
        elapsed,
        frames,
        simSteps,
        input: { ...currentInput },
        physics: physics.snapshot(),
        averageFrame:
          frameTimes.reduce((a, b) => a + b, 0) /
          Math.max(1, frameTimes.length),
      };
    },
  };
  requestAnimationFrame(animate);
} catch (e) {
  console.error(e);
  fail(
    "The garage couldn’t open.",
    "Open this file in a browser with WebGL and graphics acceleration enabled.",
  );
}
