import type { PerspectiveCamera, Scene, Vector3, WebGLRenderer } from "three";
import type { DrivingInput } from "./physics.ts";
import type { LessonStage } from "./rules.ts";
import type { GarageObstacle } from "./scene.ts";
import { require2DContext } from "./canvas.ts";
import { GarageAudio } from "./audio.ts";
import { DriftPhysics } from "./physics.ts";
import {
  CornerLesson,
  DriftChain,
  LINK_SECONDS,
  practiceCourse,
} from "./rules.ts";
import { createGarageScene, WIDTH, LENGTH } from "./scene.ts";

type Mode = "free" | "practice";
type BankedChain = { points: number; until: number };
type CameraDrag = { id: number; x: number; yaw: number };
type LookControls = Omit<HTMLElement, "hidePopover"> & {
  hidePopover?: HTMLElement["hidePopover"];
};

interface GarageInspection {
  readonly ready: boolean;
  readonly physics: DriftPhysics;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly renderer: WebGLRenderer;
  readonly obstacles: Array<GarageObstacle>;
  readonly sound: GarageAudio;
  readonly state: {
    running: boolean;
    paused: boolean;
    muted: boolean;
    cameraMode: number;
    orbitYaw: number;
    mode: Mode;
    lesson: LessonStage;
    sessionScore: number;
    best: number;
    chain: number;
    scoring: boolean;
    recovering: boolean;
    elapsed: number;
    frames: number;
    simSteps: number;
    input: DrivingInput;
    physics: ReturnType<DriftPhysics["snapshot"]>;
    averageFrame: number;
  };
}

declare global {
  interface Window {
    __garage?: GarageInspection;
  }
}

const THREE = globalThis.THREE;
const FIXED_STEP = 1 / 120;
const spawn = { x: -15, z: -27, heading: 0 };

function $(id: string): HTMLElement;
function $<Tag extends keyof HTMLElementTagNameMap>(
  id: string,
  tag: Tag,
): HTMLElementTagNameMap[Tag];
function $(id: string, tag?: keyof HTMLElementTagNameMap): HTMLElement {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing game element #${id}.`);
  }
  if (tag && (element.localName !== tag || element.namespaceURI !== "http://www.w3.org/1999/xhtml")) {
    throw new Error(`Expected #${id} to be an HTML ${tag} element.`);
  }
  return element;
}
function isElement(target: EventTarget | null): target is Element {
  return target !== null && "nodeType" in target && target.nodeType === Node.ELEMENT_NODE;
}
type FocusableElement = Element & Pick<HTMLElement, "focus">;
function isFocusable(element: Element | null): element is FocusableElement {
  return element !== null && "focus" in element && typeof element.focus === "function";
}
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const view = $("view", "canvas"),
  modal = $("modal"),
  welcome = $("welcome"),
  restartDialog = $("restartDialog", "dialog"),
  lookControls: LookControls = $("lookControls");
const hudLayer = $("hud"),
  lookButton = $("look", "button");
let garageFailed = false;
function fail(title: string, message: string) {
  garageFailed = true;
  restartDialog.close();
  lookControls.hidePopover?.();
  for (const area of [view, hudLayer, welcome, modal]) {
    area.inert = true;
  }
  $("errorTitle").textContent = title;
  $("errorText").textContent = message;
  $("error").hidden = false;
  $("reload").focus();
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
    createDrivingEffects,
  } = createGarageScene(THREE, view);
  const sound = new GarageAudio();
  function createRun() {
    return {
      physics: new DriftPhysics(spawn),
      chain: new DriftChain(),
      lesson: new CornerLesson(),
      effects: createDrivingEffects(),
      score: 0,
      elapsed: 0,
      wheelAngle: 0,
      bank: null as BankedChain | null,
    };
  }
  type Run = ReturnType<typeof createRun>;
  type SessionRuns = { free: Run; practice?: Run };
  const runs: SessionRuns = { free: createRun() };
  let run = runs.free;
  const neutral: DrivingInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  const keys = new Set<string>(),
    touch = new Map<number, HTMLElement>(),
    pedalKeys = new Map<string, HTMLElement>(),
    pedalToggles = new Set<HTMLElement>();
  const pedals = [...document.querySelectorAll<HTMLElement>("[data-control]")];
  const letterShortcuts = $("letterShortcuts", "input");
  const shortcutButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-letter-key]"),
    (button) => ({ button, title: button.title, letter: button.dataset.letterKey }),
  );
  const drivingInstructions = $("drivingInstructions");
  const baseInstructions = drivingInstructions.textContent?.trim() ?? "";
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
    audioRequest = 0,
    cameraMode = 0,
    mode: Mode = "free";
  let best = 0,
    toastUntil = 0;
  let currentInput = neutral,
    focusBeforePause: FocusableElement | null = null;
  let orbit: CameraDrag | null = null,
    orbitSelected = false,
    orbitYaw = 0;
  let camHeading = spawn.heading;
  const camPosition = new THREE.Vector3(),
    camTarget = new THREE.Vector3();

  try {
    const storedBest = Number(localStorage.getItem("after-hours-best-v1"));
    best = Number.isSafeInteger(storedBest) && storedBest > 0 ? storedBest : 0;
    muted = localStorage.getItem("after-hours-muted-v1") === "1";
    letterShortcuts.checked = localStorage.getItem("after-hours-letter-shortcuts-v1") !== "0";
  } catch {
    // Keep the default settings when storage is unavailable.
  }
  sound.setMuted(muted);

  function updateLetterShortcuts() {
    const enabled = letterShortcuts.checked;
    document.body.classList.toggle("letter-shortcuts-off", !enabled);
    drivingInstructions.textContent = enabled
      ? `${baseInstructions} W, A, S and D also work.`
      : baseInstructions;
    for (const { button, title, letter } of shortcutButtons) {
      if (enabled && letter) {
        button.title = `${title} (${letter})`;
        button.setAttribute("aria-keyshortcuts", letter);
      } else {
        button.title = title;
        button.removeAttribute("aria-keyshortcuts");
      }
    }
  }
  updateLetterShortcuts();
  letterShortcuts.addEventListener("change", () => {
    updateLetterShortcuts();
    try {
      localStorage.setItem("after-hours-letter-shortcuts-v1", letterShortcuts.checked ? "1" : "0");
    } catch {
      // The current setting still applies for this session.
    }
  });

  function clearInput() {
    keys.clear();
    touch.clear();
    pedalKeys.clear();
    pedalToggles.clear();
    currentInput = neutral;
    for (const button of pedals) {
      updatePedal(button);
    }
  }
  function toast(text: string, seconds = 2, hint = false) {
    const notification = $("toast");
    notification.toggleAttribute("data-hint", hint);
    notification.textContent = text;
    toastUntil = performance.now() + seconds * 1000;
    notification.style.opacity = "1";
  }
  function muteUI() {
    $("mute").setAttribute("aria-pressed", String(!muted));
    const unavailable = !!$("audioStatus").textContent;
    $("mute").toggleAttribute("data-unavailable", unavailable);
    $("soundIcon")
      .querySelector(".waves")
      ?.setAttribute(
        "d",
        muted || unavailable
          ? "M17 9l5 6M22 9l-5 6"
          : "M16 8c3 2 3 6 0 8M18 5c5 4 5 10 0 14",
      );
  }
  muteUI();
  async function startAudio() {
    const request = ++audioRequest;
    if (muted) {
      $("audioStatus").textContent = "";
      muteUI();
      return;
    }
    const ok = await sound.start();
    if (request !== audioRequest || garageFailed) {
      return;
    }
    $("audioStatus").textContent = ok
      ? ""
      : "Sound unavailable. Pause and resume to retry.";
    muteUI();
  }
  function toggleMute() {
    muted = !muted;
    sound.setMuted(muted);
    if (running && !paused) {
      void startAudio();
    }
    try {
      localStorage.setItem("after-hours-muted-v1", muted ? "1" : "0");
    } catch {
      // The current mute setting still applies for this session.
    }
    muteUI();
  }
  function viewState() {
    sceneDirty = hudDirty = true;
    sound.setPaused(!running || paused);
    practicePaint.visible = mode === "practice";
    welcome.classList.toggle("hidden", running || paused);
    modal.classList.toggle("hidden", !paused);
    hudLayer.inert = view.inert = paused || !running;
    const canOrbit = running && !paused && cameraMode !== 2;
    lookButton.disabled = cameraMode === 2;
    if (!canOrbit) {
      lookControls.hidePopover?.();
    }
    view.classList.toggle("orbit-ready", canOrbit);
  }
  function switchRun(next: Mode) {
    for (const object of run.effects.objects) {
      object.visible = false;
    }
    run = runs[next] ??= createRun();
    for (const object of run.effects.objects) {
      object.visible = true;
    }
    accumulator = 0;
    endOrbit(true);
    cameraSnap = true;
    clearToast();
    $("bankStatus").textContent = "";
    mode = next;
    const practice = mode === "practice";
    document.body.classList.toggle("practice", practice);
    $("lessonStatus").classList.toggle("hidden", !practice);
    $("modeLabel").textContent =
      practice ? "B2 / PRACTICE CORNER" : "B2 / FREE RUN";
    $("scoreLabel").textContent = practice ? "PRACTICE SCORE" : "SESSION SCORE";
    $("bestLabel").textContent = practice ? "FREE RUN BEST" : "PERSONAL BEST";
    $("switchMode").textContent = practice ? "FREE RUN" : "PRACTICE CORNER";
    paintLesson();
  }
  function begin(next: Mode = "free") {
    if (garageFailed || (running && !paused && mode === next)) {
      return;
    }
    const opening = !running;
    if (mode !== next) {
      switchRun(next);
    }
    running = true;
    paused = false;
    focusBeforePause = null;
    clearInput();
    viewState();
    view.focus({ preventScroll: true });
    void startAudio();
    lastTime = performance.now();
    if (opening && mode === "free") {
      toast(
        matchMedia("(pointer: coarse)").matches
          ? "TURN · TAP E-BRAKE · STEER BACK"
          : "TURN · TAP SPACE · STEER BACK",
        3.5,
        true,
      );
    }
  }
  function pause(show: boolean) {
    if (garageFailed || paused === show) {
      return;
    }
    if (show) {
      const active = document.activeElement;
      focusBeforePause = lookControls.contains(active)
        ? lookButton
        : isFocusable(active) ? active : null;
    }
    paused = show;
    clearInput();
    endOrbit(true);
    viewState();
    if (show) {
      $("resume").focus();
    } else {
      if (running) {
        void startAudio();
      }
      const restore = focusBeforePause;
      const destination =
        restore &&
        restore !== document.body &&
        !restore.matches(":disabled") &&
        restore.getClientRects().length > 0 &&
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
  function clearToast() {
    $("toast").style.opacity = "0";
    $("toast").textContent = "";
    toastUntil = 0;
  }
  function resetSession() {
    run.physics.reset(spawn);
    run.chain.reset();
    run.lesson.reset();
    run.score = run.elapsed = run.wheelAngle = accumulator = 0;
    run.bank = null;
    sceneDirty = hudDirty = true;
    $("chain").hidden = true;
    clearToast();
    $("bankStatus").textContent = "";
    run.effects.reset();
    clearInput();
    endOrbit(true);
    camHeading = spawn.heading;
    cameraSnap = true;
    paintLesson();
  }
  function restart() {
    resetSession();
    if (paused) {
      pause(false);
    }
    if (mode === "free") {
      toast("RUN RESTARTED");
    }
  }
  function requestRestart() {
    const stage = run.lesson.stage;
    const practiceEnded =
      mode === "practice" &&
      (stage === "complete" ||
        stage === "contact" ||
        stage.startsWith("missed"));
    const hasScore = run.score > 0 || run.chain.points > 0;
    if (!hasScore && (run.physics.distance === 0 || practiceEnded)) {
      restart();
      return;
    }
    lookControls.hidePopover?.();
    pause(true);
    restartDialog.returnValue = "";
    restartDialog.showModal();
  }
  restartDialog.addEventListener("close", () => {
    if (garageFailed) {
      return;
    }
    if (restartDialog.returnValue === "restart") {
      restart();
    } else {
      pause(false);
    }
  });
  function cycleCamera() {
    cameraMode = (cameraMode + 1) % 3;
    const active = document.activeElement;
    const moveFocus =
      cameraMode === 2 && (active === lookButton || lookControls.contains(active));
    endOrbit(true);
    cameraSnap = true;
    viewState();
    if (moveFocus) {
      $("camera").focus({ preventScroll: true });
    }
    toast(["CHASE CAMERA", "WIDE CAMERA", "BONNET CAMERA"][cameraMode], 1.5);
  }
  $("start").addEventListener("click", () => begin("free"));
  $("practiceStart").addEventListener("click", () => begin("practice"));
  $("switchMode").addEventListener("click", () =>
    begin(mode === "free" ? "practice" : "free"),
  );
  $("mute").addEventListener("click", toggleMute);
  $("restart").addEventListener("click", requestRestart);
  $("camera").addEventListener("click", cycleCamera);
  $("help").addEventListener("click", () => pause(true));
  $("closeModal").addEventListener("click", () => pause(false));
  $("resume").addEventListener("click", () =>
    running ? pause(false) : begin(),
  );
  view.tabIndex = -1;
  viewState();
  if (matchMedia("(pointer: coarse)").matches) {
    const touchHelp = document.querySelector(".touch-help");
    if (touchHelp) {
      document.querySelector(".keyboard-controls")?.before(touchHelp);
    }
  }

  addEventListener("keydown", (event) => {
    if (
      garageFailed || restartDialog.open || event.defaultPrevented ||
      event.altKey || event.ctrlKey || event.metaKey
    ) {
      return;
    }
    const code = event.code;
    if (code === "Tab" && paused) {
      const stops: Array<FocusableElement> = [...modal.querySelectorAll<HTMLElement>("button, summary, input")]
        .filter((element) =>
          element.getClientRects().length > 0 &&
          !element.matches(":disabled, details:not([open]) :not(summary)"),
        );
      const active = document.activeElement;
      const index = isFocusable(active) ? stops.indexOf(active) : -1;
      if (
        index < 0 ||
        (event.shiftKey ? index === 0 : index === stops.length - 1)
      ) {
        event.preventDefault();
        stops[event.shiftKey ? stops.length - 1 : 0].focus();
      }
      return;
    }
    if (code === "Escape") {
      if (lookControls.hidePopover && lookControls.matches(":popover-open")) {
        return;
      }
      if (!event.repeat) {
        pause(!paused);
      }
      return;
    }
    const target = event.target;
    const button = isElement(target)
      ? target.closest<HTMLElement>("button, a[href], input, select, textarea, summary")
      : null;
    if (
      button &&
      (code === "Space" || code === "Enter" || code === "NumpadEnter")
    ) {
      if (running && !paused && button.dataset.control) {
        event.preventDefault();
        if (!event.repeat) {
          pedalKeys.set(code, button);
          updatePedal(button);
        }
      }
      return;
    }
    if (code === "Enter" && !running && !paused && !event.repeat) {
      begin();
      return;
    }
    if (!running || paused || (!letterShortcuts.checked && code.startsWith("Key"))) {
      return;
    }
    if (driveKeys.has(code)) {
      event.preventDefault();
      if (!event.repeat) {
        keys.add(code);
      }
      return;
    }
    if (event.repeat) {
      return;
    }
    if (code === "KeyM") {
      toggleMute();
    }
    if (code === "KeyR") {
      requestRestart();
    }
    if (code === "KeyC") {
      cycleCamera();
    }
  });
  addEventListener("keyup", (event) => {
    keys.delete(event.code);
    const pedal = pedalKeys.get(event.code);
    if (pedal) {
      pedalKeys.delete(event.code);
      updatePedal(pedal);
    }
  });
  function pedalHeld(button: HTMLElement) {
    return (
      pedalToggles.has(button) ||
      [...pedalKeys.values()].includes(button) ||
      [...touch.values()].includes(button)
    );
  }
  function updatePedal(button: HTMLElement) {
    button.classList.toggle("held", pedalHeld(button));
    button.setAttribute("aria-pressed", String(pedalToggles.has(button)));
  }
  for (const button of pedals) {
    updatePedal(button);
    button.addEventListener("pointerdown", (event) => {
      if (!running || paused || event.button !== 0) {
        return;
      }
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      touch.set(event.pointerId, button);
      updatePedal(button);
    });
    const release = (event: PointerEvent) => {
      touch.delete(event.pointerId);
      updatePedal(button);
    };
    for (const action of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      button.addEventListener(action, release);
    }
    button.addEventListener("blur", () => {
      for (const [code, pedal] of pedalKeys) {
        if (pedal === button) {
          pedalKeys.delete(code);
        }
      }
      updatePedal(button);
    });
    button.addEventListener("click", (event) => {
      // Assistive technologies invoke buttons without a physical press.
      if (!running || paused || event.detail !== 0) {
        return;
      }
      if (!pedalToggles.delete(button)) {
        pedalToggles.add(button);
      }
      updatePedal(button);
    });
  }
  function suspendDriving() {
    clearInput();
    if (running && !paused) {
      pause(true);
    }
  }
  addEventListener("blur", suspendDriving);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      suspendDriving();
    }
  });
  function input() {
    const held = new Set(
      [...touch.values(), ...pedalKeys.values(), ...pedalToggles].map(
        (button) => button.dataset.control,
      ),
    );
    const action = (name: string, ...codes: Array<string>) =>
      Number(held.has(name) || codes.some((code) => keys.has(code)));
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
    orbitSelected = false;
    view.classList.remove("orbit-drag");
    if (id !== undefined && view.hasPointerCapture(id)) {
      view.releasePointerCapture(id);
    }
    if (reset || reducedMotion.matches) {
      orbitYaw = 0;
      if (reducedMotion.matches) {
        cameraSnap = true;
      }
    }
  }
  for (const button of lookControls.querySelectorAll<HTMLElement>("[data-look]")) {
    button.addEventListener("click", () => {
      if (!running || paused || cameraMode === 2) {
        return;
      }
      const look = button.dataset.look;
      const direction = look === "left" ? 1 : look === "right" ? -1 : 0;
      orbitYaw = direction
        ? clamp(orbitYaw + (direction * Math.PI) / 4, -Math.PI, Math.PI)
        : 0;
      orbitSelected = orbitYaw !== 0;
      if (reducedMotion.matches) {
        cameraSnap = true;
      }
    });
  }
  view.addEventListener("pointerdown", (event) => {
    if (
      !running ||
      paused ||
      cameraMode === 2 ||
      orbit ||
      event.button !== 0 ||
      event.pointerType !== "mouse"
    ) {
      return;
    }
    view.setPointerCapture(event.pointerId);
    orbit = { id: event.pointerId, x: event.clientX, yaw: orbitYaw };
    view.classList.add("orbit-drag");
  });
  view.addEventListener("pointermove", (event) => {
    if (orbit?.id === event.pointerId) {
      orbitYaw = clamp(
        orbit.yaw + (orbit.x - event.clientX) * 0.009,
        -Math.PI,
        Math.PI,
      );
    }
  });
  for (const action of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    view.addEventListener(action, (event) => {
      if (orbit?.id === event.pointerId) {
        endOrbit();
      }
    });
  }

  const handbrakeHint = matchMedia("(pointer: coarse)").matches
    ? "E-brake"
    : "Space";
  const lessonCopy: Record<LessonStage, string> = {
    entry: "Cross the TURN IN line at about 30 km/h.",
    slide: `Turn right in the marked zone and tap ${handbrakeHint}.`,
    exit: "Steer against the slide. Straighten for GRIP EXIT.",
    complete: "Corner complete. Restart to practice again.",
    "missed-entry": "Missed entry. Restart and cross TURN IN.",
    "missed-slide": `No drift in the zone. Restart and tap ${handbrakeHint}.`,
    "missed-exit": "No clean exit. Restart and straighten before GRIP EXIT.",
    contact: "Hit an obstacle. Restart for a clean run.",
  };
  function paintLesson() {
    const element = $("lessonStatus");
    const text = lessonCopy[run.lesson.stage];
    if (element.textContent !== text) {
      element.textContent = text;
    }
  }
  function paintChain() {
    const { points, multiplier, grace, scoring } = run.chain;
    const bank = run.bank?.points ?? 0;
    const displayBank = bank > 0 && points === 0;
    const panel = $("chain");
    panel.hidden = !(displayBank || points > 0);
    if (panel.hidden) {
      return;
    }
    $("chainLabel").textContent = displayBank
      ? "POINTS BANKED"
      : scoring
        ? "SCORING DRIFT"
        : "STRAIGHTEN TO BANK";
    $("chainValue").textContent = displayBank
      ? "+" + bank.toLocaleString()
      : Math.floor(points).toLocaleString();
    $("multiplier").textContent = displayBank
      ? ""
      : "×" + multiplier.toFixed(1);
    $("chainBar").style.width = Math.max(0, (grace / LINK_SECONDS) * 100) + "%";
  }
  function stepSession(controls: DrivingInput, now: number) {
    const { physics, chain, lesson, effects } = run;
    const dt = FIXED_STEP;
    physics.update(dt, controls, obstacles);
    chain.step(dt, physics, controls.handbrake);
    if (chain.banked) {
      run.score += chain.banked;
      run.bank = { points: chain.banked, until: now + 1300 };
      const points = chain.banked === 1 ? "point" : "points";
      $("bankStatus").textContent =
        `${chain.banked.toLocaleString()} ${points} banked. Score ${run.score.toLocaleString()}.`;
      if (mode === "free" && run.score > best) {
        best = run.score;
        try {
          localStorage.setItem("after-hours-best-v1", String(best));
        } catch {
          // The best score is still available for this session.
        }
      }
    }
    if (chain.event === "contact" || chain.event === "contact-lost") {
      run.bank = null;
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
      run.bank = null;
      toast(
        chain.event === "too-short"
          ? "SLIDE TOO SHORT"
          : "NO CLEAN EXIT · CHAIN LOST",
        1.4,
      );
    }
    if (mode === "practice") {
      lesson.step(physics, chain);
    }
    effects.step(dt, physics);
    run.wheelAngle += (physics.forwardSpeed / 0.322) * dt;
    run.elapsed += dt;
    simSteps++;
  }

  let cameraSnap = true;
  const desired = new THREE.Vector3(),
    target = new THREE.Vector3();
  function cameraCollision(from: Vector3, to: Vector3) {
    let length = 1;
    for (const o of obstacles) {
      if (o.height < 1.8) {
        continue;
      }
      const dx = to.x - from.x,
        dz = to.z - from.z;
      let tmin = 0,
        tmax = 1;
      for (const axis of ["x", "z"] as const) {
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
          if (a > b) {
            [a, b] = [b, a];
          }
          tmin = Math.max(tmin, a);
          tmax = Math.min(tmax, b);
        }
      }
      if (tmin <= tmax && tmin > 0 && tmin < length) {
        length = Math.max(0.2, tmin - 0.035);
      }
    }
    to.lerpVectors(from, to, length);
    to.x = clamp(to.x, -36.9, 36.9);
    to.z = clamp(to.z, -44.9, 44.9);
  }
  function updateVisuals(dt: number) {
    const { physics, wheelAngle } = run;
    const casterMoved =
      car.group.position.x !== physics.x ||
      car.group.position.z !== physics.z ||
      car.group.rotation.y !== physics.heading ||
      car.body.rotation.z !== physics.roll ||
      car.body.rotation.x !== physics.pitch ||
      car.frontWheels[0].rotation.y !== physics.steering ||
      car.wheels[0].rotation.x !== wheelAngle;
    car.group.position.set(physics.x, 0, physics.z);
    car.group.rotation.y = physics.heading;
    car.body.rotation.z = physics.roll;
    car.body.rotation.x = physics.pitch;
    for (const f of car.frontWheels) {
      f.rotation.y = physics.steering;
    }
    for (const w of car.wheels) {
      w.rotation.x = wheelAngle;
    }
    if (car.tailLights.length) {
      car.tailLights[0].material.emissiveIntensity = currentInput.brake
        ? 2.0
        : 0.32;
    }
    contact.position.set(physics.x, 0.016, physics.z);
    contact.rotation.z = physics.heading;
    const sn = Math.sin(physics.heading),
      cs = Math.cos(physics.heading);
    headPool.position.set(physics.x + sn * 6.1, 0.019, physics.z + cs * 6.1);
    headPool.rotation.z = physics.heading;
    const snapThisFrame = cameraSnap;
    const hd = Math.atan2(
      Math.sin(physics.heading - camHeading),
      Math.cos(physics.heading - camHeading),
    );
    camHeading += hd * (1 - Math.exp(-dt * (cameraMode === 2 ? 18 : 4.7)));
    if (cameraSnap) {
      camHeading = physics.heading;
    }
    if (!orbit && !orbitSelected) {
      orbitYaw *= Math.exp(-dt * 5);
    }
    const cameraHeading = camHeading + orbitYaw;
    const s = Math.sin(cameraHeading),
      c = Math.cos(cameraHeading),
      speed = physics.speed;
    if (cameraMode === 2) {
      desired.set(physics.x + sn * 1.15, 1.12, physics.z + cs * 1.15);
      target.set(physics.x + sn * 13, 1.07, physics.z + cs * 13);
    } else {
      const distance = cameraMode === 1 ? 10.2 : 7.4;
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
      (reducedMotion.matches ? 0 : Math.min(5, speed * 0.15));
    camera.fov = snapThisFrame
      ? wantFov
      : camera.fov + (wantFov - camera.fov) * (1 - Math.exp(-dt * 3));
    camera.updateProjectionMatrix();
    // Texel-sized shadow following avoids subpixel crawling across the concrete.
    const snapX = Math.round(physics.x * 32) / 32,
      snapZ = Math.round(physics.z * 32) / 32;
    sun.position.set(snapX - 14, 24, snapZ - 10);
    sun.target.position.set(snapX, 0, snapZ);
    return casterMoved;
  }
  const mg = require2DContext($("map", "canvas"));
  function drawMap() {
    const { physics } = run;
    mg.clearRect(0, 0, 260, 266);
    mg.save();
    mg.translate(130, 133);
    // World +Z points toward the top of the map. Use one projection for the
    // course, obstacles and the moving car.
    mg.scale(-2.6, -2.6);
    mg.strokeStyle = "#a3b3b1a6";
    mg.lineWidth = 0.9;
    mg.strokeRect(-WIDTH / 2, -LENGTH / 2, WIDTH, LENGTH);
    mg.fillStyle = "#91a4a546";
    mg.fillRect(-5.5, -14.7, 11, 29.4);
    mg.strokeStyle = "#bac7b988";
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
      mg.fillStyle = "#ffe1a4";
      mg.fillRect(entry.minX, entry.z - 0.5, entry.maxX - entry.minX, 1);
      mg.strokeStyle = "#d7f796";
      mg.lineWidth = 1;
      mg.setLineDash([1.5, 1]);
      mg.beginPath();
      mg.moveTo(exit.minX, exit.z);
      mg.lineTo(exit.maxX, exit.z);
      mg.stroke();
      mg.setLineDash([]);
    }
    mg.fillStyle = "#bdc6bfc0";
    for (const o of obstacles) {
      if (o.type === "column") {
        mg.fillRect(o.x - 0.9, o.z - 0.9, 1.8, 1.8);
      }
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
  function hud(dt: number, now: number) {
    if (toastUntil && now >= toastUntil) {
      clearToast();
    }
    hudClock += dt;
    if (!hudDirty && (paused || !running || hudClock < 0.05)) {
      return;
    }
    hudClock = 0;
    hudDirty = false;
    const { physics, chain } = run;
    $("speed").textContent = String(Math.round(physics.speed * 3.6)).padStart(
      3,
      "0",
    );
    const gear =
      physics.speed < 0.45 && !currentInput.throttle
        ? "N"
        : physics.forwardSpeed < -0.25
          ? "R"
          : String(physics.gear);
    if ($("gear").textContent !== gear) {
      $("gear").textContent = gear;
      const gearLabel = gear === "N" ? "neutral" : gear === "R" ? "reverse" : gear;
      $("gearReadout").setAttribute("aria-label", `Gear: ${gearLabel}`);
    }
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
    $("rpmValue").textContent = String(Math.round(physics.rpm));
    $("tachTrack").style.setProperty(
      "--rpm-fill",
      `${clamp(physics.rpm / 8500, 0, 1) * 100}%`,
    );
    $("score").textContent = String(run.score).padStart(6, "0");
    $("best").textContent = String(best).padStart(6, "0");
    drawMap();
  }
  let lastTime = performance.now(),
    accumulator = 0,
    frames = 0,
    simSteps = 0;
  const frameTimes: Array<number> = [];
  function animate(now: number) {
    if (garageFailed) {
      return;
    }
    requestAnimationFrame(animate);
    const rawDt = Math.max(0, (now - lastTime) / 1000),
      dt = Math.min(0.075, rawDt);
    lastTime = now;
    frames++;
    frameTimes.push(rawDt);
    if (frameTimes.length > 120) {
      frameTimes.shift();
    }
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

    sound.update(dt, run.physics, currentInput);
    const bankExpired = run.bank !== null && now >= run.bank.until;
    if (bankExpired) {
      run.bank = null;
    }
    if (driving || hudDirty || bankExpired) {
      if (mode === "practice") {
        paintLesson();
      }
      paintChain();
    }
    hud(dt, now);
    if (driving || sceneDirty) {
      const casterMoved = updateVisuals(driving ? dt : 0);
      run.effects.flush();
      reflection.render(casterMoved);
      sceneDirty = false;
    }
  }
  function resize() {
    if (garageFailed) {
      return;
    }
    renderer.setDrawingBufferSize(innerWidth, innerHeight, Math.min(devicePixelRatio, 1.6));
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    reflection.resize(innerWidth, innerHeight);
    sceneDirty = hudDirty = true;
    cameraSnap = true;
  }
  addEventListener("resize", resize);
  reducedMotion.addEventListener("change", () => {
    cameraSnap = sceneDirty = true;
  });
  resize();
  updateVisuals(0);
  hud(0, performance.now());
  view.addEventListener("webglcontextlost", () => {
    pause(true);
    fail(
      "Graphics were interrupted.",
      "Reload to reopen the garage. The current run will end.",
    );
  });
  // Regression probes use the same keyboard and animation loop as the game.
  window.__garage = {
    ready: true,
    get physics() {
      return run.physics;
    },
    scene,
    camera,
    renderer,
    obstacles,
    sound,
    get state() {
      const { physics, chain, lesson } = run;
      return {
        running,
        paused,
        muted,
        cameraMode,
        orbitYaw,
        mode,
        lesson: lesson.stage,
        sessionScore: run.score,
        best,
        chain: chain.points,
        scoring: chain.scoring,
        recovering: chain.recovering,
        elapsed: run.elapsed,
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
} catch {
  fail(
    "The garage couldn’t open.",
    "Open this file in a browser with WebGL and graphics acceleration enabled.",
  );
}
