export interface GroundPoint {
  x: number;
  z: number;
}

interface Spawn extends GroundPoint {
  heading: number;
}

export interface CollisionBox extends GroundPoint {
  hx: number;
  hz: number;
}

export interface DrivingInput {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
}

/* RX-7 garage handling: fixed-step two-axle model, rear-wheel drive, load transfer,
 * tire saturation and swept-in-small-steps oriented-body contact resolution.
 * Units are metres, seconds and radians. +Z is forward; +yaw/+steer turns right.
 * frontLoad/rearLoad are fractions of total static weight. */
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const approach = (a: number, b: number, rate: number, dt: number) => a + (b - a) * (1 - Math.exp(-rate * dt));
const mass = 1240,
  inertia = 2140,
  wheelbase = 2.43,
  frontArm = 1.19,
  rearArm = 1.24;
const halfWidth = 0.91,
  halfLength = 2.12,
  gravity = 9.81;
export class DriftPhysics {
  declare x: number;
  declare z: number;
  declare heading: number;
  declare vx: number;
  declare vz: number;
  declare yawRate: number;
  declare speed: number;
  declare forwardSpeed: number;
  declare slipAngle: number;
  declare steering: number;
  declare rpm: number;
  declare gear: number;
  declare roll: number;
  declare pitch: number;
  declare frontLoad: number;
  declare rearLoad: number;
  declare skid: number;
  declare collisionImpulse: number;
  declare collisions: number;
  declare ax: number;
  declare ay: number;
  declare rearSlip: number;
  declare frontSlip: number;
  declare distance: number;
  declare _hitCooldown: number;
  declare _shiftCooldown: number;
  declare _reverseHold: number;
  declare _rearBreakaway: number;
  declare contacted: boolean;

  constructor(spawn: Partial<Spawn> = {}) {
    this.reset(spawn);
  }
  reset({ x = 0, z = 0, heading = 0 }: Partial<Spawn> = {}) {
    this.x = x;
    this.z = z;
    this.heading = heading;
    this.vx = 0;
    this.vz = 0;
    this.yawRate = 0;
    this.speed = 0;
    this.forwardSpeed = 0;
    this.slipAngle = 0;
    this.steering = 0;
    this.rpm = 950;
    this.gear = 1;
    this.roll = 0;
    this.pitch = 0;
    this.frontLoad = 0.51;
    this.rearLoad = 0.49;
    this.skid = 0;
    this.collisionImpulse = 0;
    this.collisions = 0;
    this.contacted = false;
    this.ax = 0;
    this.ay = 0;
    this.rearSlip = 0;
    this.frontSlip = 0;
    this.distance = 0;
    this._hitCooldown = 0;
    this._shiftCooldown = 0;
    this._reverseHold = 0;
    this._rearBreakaway = 0;
  }
  update(dt: number, input: Partial<DrivingInput> = {}, obstacles: ReadonlyArray<CollisionBox> = []) {
    // Also safe for callers that supply an occasional long browser frame.
    dt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    const count = Math.max(1, Math.ceil(dt * 120));
    const step = dt / count;
    for (let i = 0; i < count; i++) {
      this._step(step, input, obstacles);
    }
  }
  _step(dt: number, input: Partial<DrivingInput>, obstacles: ReadonlyArray<CollisionBox>) {
    if (dt === 0) {
      return;
    }
    const throttle = clamp(input.throttle || 0, 0, 1);
    const brake = clamp(input.brake || 0, 0, 1);
    const steer = clamp(input.steer || 0, -1, 1);
    const handbrake = !!input.handbrake;
    this._hitCooldown = Math.max(0, this._hitCooldown - dt);
    this._shiftCooldown = Math.max(0, this._shiftCooldown - dt);
    this.collisionImpulse *= Math.exp(-7 * dt);
    this.contacted = false;
    const s = Math.sin(this.heading),
      c = Math.cos(this.heading);
    const u = this.vx * s + this.vz * c;
    const v = this.vx * c - this.vz * s;
    const speed = Math.hypot(u, v);
    // Steering keeps countersteer authority at speed, with a progressive rack.
    const steerLimit = 0.58 - 0.19 * clamp(speed / 22, 0, 1);
    this.steering = approach(
      this.steering,
      steer * steerLimit,
      steer ? 8.6 : 11,
      dt,
    );
    // Holding the brake after stopping selects reverse, without an abrupt reversal.
    if (brake > 0.2 && throttle < 0.05 && u < 0.45) {
      this._reverseHold += dt;
    } else {
      this._reverseHold = 0;
    }
    const reverse =
      (this._reverseHold > 0.32 || u < -0.6) && brake > 0.1 && throttle < 0.1;
    const direction = reverse ? -1 : 1;
    const driveInput = reverse ? brake : throttle;
    const brakeInput = reverse ? 0 : brake;
    const gears = [0, 3.48, 2.02, 1.39, 1.0, 0.81];
    const wheelRpm = (Math.abs(u) / (2 * Math.PI * 0.315)) * 60;
    let mechanicalRpm = wheelRpm * gears[this.gear] * 4.1;
    if (!reverse && this._shiftCooldown <= 0) {
      if (mechanicalRpm > 7400 && this.gear < 5) {
        this.gear++;
        this._shiftCooldown = 0.25;
      } else if (mechanicalRpm < 2800 && this.gear > 1) {
        this.gear--;
        this._shiftCooldown = 0.22;
      }
    }
    mechanicalRpm = wheelRpm * gears[this.gear] * 4.1;
    const wheelspin =
      driveInput * (handbrake ? 3100 : this._rearBreakaway * 1800);
    this.rpm = approach(
      this.rpm,
      clamp(
        Math.max(950 + driveInput * 1500, mechanicalRpm + wheelspin),
        900,
        8500,
      ),
      12,
      dt,
    );
    // A broad rotary power band, limited only by gearing and rear tire capacity.
    const speedFalloff = clamp(
      1 - Math.pow(Math.abs(u) / (reverse ? 6.5 : 23.6), 3),
      0,
      1,
    );
    let driveForce =
      direction *
      driveInput *
      (reverse ? 2600 : 5300 / (1 + Math.abs(u) * 0.028)) *
      speedFalloff;
    if (this._shiftCooldown > 0.16 && !reverse) {
      driveForce *= 0.44;
    }
    const rolling =
      Math.abs(u) > 0.02 ? Math.sign(u) * (155 + 0.47 * u * u) : 0;
    const braking = brakeInput * 10_800 * clamp(u / 0.45, -1, 1);
    const rearLockDrag = handbrake ? 2500 * clamp(u / 0.5, -1, 1) : 0;
    let longitudinalForce = driveForce - braking - rolling - rearLockDrag;
    this.frontLoad = clamp(
      0.51 - (this.ax * 0.5) / (gravity * wheelbase),
      0.32,
      0.73,
    );
    this.rearLoad = 1 - this.frontLoad;
    const frontNormal = mass * gravity * this.frontLoad;
    const rearNormal = mass * gravity * this.rearLoad;
    const forwardDirection = u < -0.1 ? -1 : 1;
    const denom = Math.max(Math.abs(u), 2.0);
    const alphaFront =
      Math.atan2(v + frontArm * this.yawRate, denom) -
      this.steering * forwardDirection;
    const alphaRear = Math.atan2(v - rearArm * this.yawRate, denom);
    this.frontSlip = alphaFront;
    this.rearSlip = alphaRear;
    const breakawayTarget = clamp((Math.abs(alphaRear) - 0.1) / 0.32, 0, 1);
    this._rearBreakaway = approach(
      this._rearBreakaway,
      handbrake ? 1 : breakawayTarget,
      handbrake ? 13 : 5,
      dt,
    );
    const frontCapacity = frontNormal * 1.23;
    const baseRearCapacity = rearNormal * (1.1 - 0.15 * this._rearBreakaway);
    const longitudinalUse = clamp(
      Math.abs(driveForce) / (baseRearCapacity + 1),
      0,
      0.91,
    );
    const rearCapacity =
      baseRearCapacity *
      Math.sqrt(1 - longitudinalUse * longitudinalUse) *
      (handbrake ? 0.23 : 1);
    // Smooth saturation avoids the chatter produced by clamping linear tire forces.
    let frontLateral =
      -frontCapacity * Math.tanh((alphaFront * 78_000) / frontCapacity);
    let rearLateral =
      -rearCapacity *
      Math.tanh((alphaRear * 72_000) / Math.max(rearCapacity, 1));
    const lowSpeedGrip = clamp(Math.abs(u) / 2.4, 0, 1);
    frontLateral *= lowSpeedGrip;
    rearLateral *= lowSpeedGrip;
    longitudinalForce -= frontLateral * Math.sin(this.steering);
    const lateralForce = frontLateral * Math.cos(this.steering) + rearLateral;
    let yawAcceleration =
      (frontArm * frontLateral * Math.cos(this.steering) -
        rearArm * rearLateral) /
      inertia;
    // Modest stability assistance helps catch slides without suppressing slip.
    const catching =
      !handbrake && steer * this.yawRate < 0 && this._rearBreakaway > 0.12;
    yawAcceleration -=
      this.yawRate * (0.7 + (handbrake ? 0 : 0.2) + (catching ? 1.25 : 0));
    this.yawRate += yawAcceleration * dt;
    const kinematicYaw = (u / wheelbase) * Math.tan(this.steering);
    const lowSpeedBlend = 1 - clamp((Math.abs(u) - 1.0) / 3.0, 0, 1);
    this.yawRate = approach(this.yawRate, kinematicYaw, lowSpeedBlend * 15, dt);
    this.yawRate = clamp(this.yawRate, -2.6, 2.6);
    this.ax = approach(this.ax, longitudinalForce / mass, 12, dt);
    this.ay = approach(this.ay, lateralForce / mass, 12, dt);
    this.vx += ((s * longitudinalForce + c * lateralForce) / mass) * dt;
    this.vz += ((c * longitudinalForce - s * lateralForce) / mass) * dt;
    // At parking speeds the contact patches settle rather than oscillating.
    if (Math.abs(u) < 2.8) {
      const newU = this.vx * s + this.vz * c;
      const newV =
        (this.vx * c - this.vz * s) *
        Math.exp(-dt * 13 * (1 - Math.abs(u) / 2.8));
      this.vx = s * newU + c * newV;
      this.vz = c * newU - s * newV;
    }
    if (speed < 0.1 && driveInput < 0.02) {
      this.vx = 0;
      this.vz = 0;
      this.yawRate *= Math.exp(-15 * dt);
    }
    this.heading += this.yawRate * dt;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this._collide(obstacles);
    this.speed = Math.hypot(this.vx, this.vz);
    this.forwardSpeed =
      this.vx * Math.sin(this.heading) + this.vz * Math.cos(this.heading);
    const lateralSpeed =
      this.vx * Math.cos(this.heading) - this.vz * Math.sin(this.heading);
    this.slipAngle =
      this.speed > 0.4
        ? Math.atan2(lateralSpeed, Math.max(0.3, Math.abs(this.forwardSpeed)))
        : 0;
    this.skid = approach(
      this.skid,
      this.speed > 2
        ? clamp(
            (Math.max(Math.abs(alphaFront), Math.abs(alphaRear)) - 0.07) * 2.7 +
              (handbrake ? 0.5 : 0),
            0,
            1,
          )
        : 0,
      12,
      dt,
    );
    this.roll = approach(
      this.roll,
      clamp((this.ay / gravity) * 0.095, -0.12, 0.12),
      7,
      dt,
    );
    this.pitch = approach(
      this.pitch,
      clamp((-this.ax / gravity) * 0.08, -0.075, 0.085),
      7,
      dt,
    );
    this.distance += this.speed * dt;
  }
  _collide(obstacles: ReadonlyArray<CollisionBox>) {
    const s = Math.sin(this.heading),
      c = Math.cos(this.heading);
    const axes = [
      [1, 0],
      [0, 1],
      [c, -s],
      [s, c],
    ];
    for (let pass = 0; pass < 3; pass++) {
      let touched = false;
      for (const obstacle of obstacles) {
        const dx = this.x - obstacle.x,
          dz = this.z - obstacle.z;
        if (
          Math.abs(dx) > obstacle.hx + 2.4 ||
          Math.abs(dz) > obstacle.hz + 2.4
        ) {
          continue;
        }
        let depth = Infinity,
          nx = 0,
          nz = 0,
          overlap = true;
        for (const [ax, az] of axes) {
          const carRadius =
            halfWidth * Math.abs(ax * c - az * s) +
            halfLength * Math.abs(ax * s + az * c);
          const boxRadius =
            obstacle.hx * Math.abs(ax) + obstacle.hz * Math.abs(az);
          const projection = dx * ax + dz * az;
          const penetration = carRadius + boxRadius - Math.abs(projection);
          if (penetration <= 0) {
            overlap = false;
            break;
          }
          if (penetration < depth) {
            depth = penetration;
            const sign = projection >= 0 ? 1 : -1;
            nx = ax * sign;
            nz = az * sign;
          }
        }
        if (!overlap) {
          continue;
        }
        touched = this.contacted = true;
        this.x += nx * (depth + 0.003);
        this.z += nz * (depth + 0.003);
        const velocityInto = this.vx * nx + this.vz * nz;
        if (velocityInto < 0) {
          const impulse = -velocityInto * 1.12;
          this.vx += impulse * nx;
          this.vz += impulse * nz;
          // Contact scrubs speed and yaw. The car can still slide along barriers.
          const tangentVelocity = -this.vx * nz + this.vz * nx;
          this.vx += tangentVelocity * nz * 0.09;
          this.vz -= tangentVelocity * nx * 0.09;
          this.yawRate *= 0.44;
          this.collisionImpulse = Math.max(
            this.collisionImpulse,
            -velocityInto,
          );
          if (-velocityInto > 1.15 && this._hitCooldown === 0) {
            this.collisions++;
            this._hitCooldown = 0.35;
          }
        }
      }
      if (!touched) {
        break;
      }
    }
  }
  snapshot() {
    return {
      x: this.x,
      z: this.z,
      heading: this.heading,
      vx: this.vx,
      vz: this.vz,
      speed: this.speed,
      forwardSpeed: this.forwardSpeed,
      yawRate: this.yawRate,
      slipAngle: this.slipAngle,
      steering: this.steering,
      rpm: this.rpm,
      gear: this.gear,
      roll: this.roll,
      pitch: this.pitch,
      skid: this.skid,
      collisions: this.collisions,
      collisionImpulse: this.collisionImpulse,
      contacted: this.contacted,
    };
  }
}
