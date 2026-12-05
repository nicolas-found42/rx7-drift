import type { DriftPhysics, GroundPoint } from "./physics.ts";

type ScoringState = Pick<
  DriftPhysics,
  "speed" | "forwardSpeed" | "slipAngle" | "yawRate" | "skid" | "contacted"
>;
type LessonCar = GroundPoint & Pick<DriftPhysics, "forwardSpeed" | "contacted">;
type CrossingGate = { z: number; minX: number; maxX: number };
type InvalidDrift = "contact" | "uncontrolled";
type ChainEvent = "" | InvalidDrift | `${InvalidDrift}-lost` | "banked" | "too-short" | "unsettled";

export const LINK_SECONDS = 1.4;
const SETTLE_SECONDS = 0.24;
export const practiceCourse = {
  entry: { z: -17, minX: -18, maxX: -12 },
  slide: { minX: -23, maxX: -15, minZ: -14, maxZ: -8 },
  exit: { z: -7.5, minX: -27, maxX: -17 },
};

export type LessonStage =
  | "entry"
  | "slide"
  | "exit"
  | "complete"
  | "missed-entry"
  | "missed-slide"
  | "missed-exit"
  | "contact";

export class DriftChain {
  declare points: number;
  declare duration: number;
  declare grace: number;
  declare settled: number;
  declare multiplier: number;
  declare recovery: number;
  declare banked: number;
  declare recovering: boolean;
  declare scoring: boolean;
  declare controlled: boolean;
  declare event: ChainEvent;

  constructor() {
    this.reset();
  }
  reset() {
    this.clear();
    this.recovering = false;
    this.recovery = 0;
    this.scoring = false;
    this.controlled = false;
    this.event = "";
    this.banked = 0;
  }
  clear() {
    this.points = 0;
    this.duration = 0;
    this.grace = 0;
    this.settled = 0;
    this.multiplier = 1;
  }
  step(dt: number, car: ScoringState, handbrake: boolean) {
    this.event = "";
    this.banked = 0;
    this.scoring = false;
    const angle = Math.abs(car.slipAngle);
    this.controlled =
      !handbrake &&
      !car.contacted &&
      car.forwardSpeed >= 1 &&
      angle <= 0.1 &&
      Math.abs(car.yawRate) <= 0.45;
    const invalid = car.contacted
      ? "contact"
      : car.speed > 2 && (angle >= 1.24 || car.forwardSpeed <= 0)
        ? "uncontrolled"
        : "";
    if (invalid) {
      if (!this.recovering || this.points > 0) {
        this.event = this.points > 0 ? `${invalid}-lost` : invalid;
      }
      this.recovering = true;
      this.recovery = 0;
      this.clear();
      return;
    }
    if (this.recovering) {
      this.recovery = this.controlled ? this.recovery + dt : 0;
      if (this.recovery >= SETTLE_SECONDS) {
        this.recovering = false;
      }
      return;
    }
    this.scoring =
      car.forwardSpeed > 2 &&
      car.speed > 4.5 &&
      car.skid > 0.22 &&
      angle > 0.13;
    if (this.scoring) {
      this.duration += dt;
      this.grace = LINK_SECONDS;
      this.settled = 0;
      this.multiplier = Math.min(4, 1 + Math.floor(this.duration / 2) * 0.5);
      this.points += dt * car.speed * angle * 12 * this.multiplier;
    } else if (this.points > 0) {
      this.grace -= dt;
      this.settled = this.controlled ? this.settled + dt : 0;
      if (this.grace < 1e-9) {
        this.banked =
          this.settled >= SETTLE_SECONDS ? Math.floor(this.points) : 0;
        this.event = this.banked
          ? "banked"
          : this.settled >= SETTLE_SECONDS
            ? "too-short"
            : "unsettled";
        this.clear();
      }
    }
  }
}

export class CornerLesson {
  declare clipped: boolean;
  declare exited: boolean;
  declare banked: boolean;
  declare stage: LessonStage;
  declare previous: GroundPoint | null;

  constructor() {
    this.reset();
  }
  reset() {
    this.stage = "entry";
    this.previous = null;
    this.clipped = false;
    this.exited = false;
    this.banked = false;
  }
  step(car: LessonCar, chain: DriftChain) {
    const last = this.previous;
    this.previous = { x: car.x, z: car.z };
    if (
      !last ||
      this.stage === "complete" ||
      this.stage.startsWith("missed") ||
      this.stage === "contact"
    ) {
      return;
    }
    if (car.contacted) {
      this.stage = "contact";
      return;
    }
    const crosses = (gate: CrossingGate) => last.z < gate.z && car.z >= gate.z;
    const inside = (gate: CrossingGate) => {
      const x =
        last.x + ((car.x - last.x) * (gate.z - last.z)) / (car.z - last.z);
      return x >= gate.minX && x <= gate.maxX;
    };
    const { entry, slide, exit } = practiceCourse;
    if (this.stage === "entry" && crosses(entry)) {
      this.stage =
        inside(entry) && car.forwardSpeed > 2 ? "slide" : "missed-entry";
    }
    if (
      this.stage === "slide" &&
      chain.scoring &&
      car.x >= slide.minX &&
      car.x <= slide.maxX &&
      car.z >= slide.minZ &&
      car.z <= slide.maxZ
    ) {
      this.clipped = true;
      this.stage = "exit";
    }
    if (!this.clipped && crosses(exit) && this.stage !== "missed-entry") {
      this.stage = "missed-slide";
    }
    if (!this.clipped) {
      return;
    }
    if (
      chain.event === "unsettled" ||
      chain.event === "too-short" ||
      chain.event === "uncontrolled-lost"
    ) {
      this.stage = "missed-exit";
      return;
    }
    if (crosses(exit) && !this.exited) {
      this.exited = inside(exit) && chain.controlled;
      if (!this.exited) {
        this.stage = "missed-exit";
        return;
      }
    }
    this.banked ||= chain.banked > 0;
    if (this.exited && this.banked) {
      this.stage = "complete";
    }
  }
}
