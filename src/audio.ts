import type { DriftPhysics, DrivingInput } from "./physics.ts";

type AudioCarState = Pick<DriftPhysics, "speed" | "skid" | "rpm" | "gear" | "collisionImpulse">;

interface AudioGraph {
  context: AudioContext;
  master: GainNode;
  engineGain: GainNode;
  engineLow: BiquadFilterNode;
  exhaust: OscillatorNode;
  bodyTone: OscillatorNode;
  harmonic: OscillatorNode;
  burbleDepth: GainNode;
  burble: OscillatorNode;
  raspGain: GainNode;
  raspFilter: BiquadFilterNode;
  whineGain: GainNode;
  whine: OscillatorNode;
  tireGain: GainNode;
  tireFilter: BiquadFilterNode;
  squealGain: GainNode;
  squealA: OscillatorNode;
  squealB: OscillatorNode;
  rollGain: GainNode;
  hitGain: GainNode;
  thudGain: GainNode;
  thud: OscillatorNode;
}

declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext;
  }
}

/* Midnight Garage — procedural rotary engine, tire scrub, and concrete reflections.
 All sound is generated locally. start() must be called from a user gesture. */

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const finite = (v: number, fallback = 0) => (Number.isFinite(v) ? v : fallback);

function buildGraph(ctx: AudioContext): AudioGraph {
  const gain = (value: number) => {
    const g = ctx.createGain();
    g.gain.value = value;
    return g;
  };
  const filter = (type: BiquadFilterType, frequency: number, q: number) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    f.Q.value = q;
    return f;
  };
  const master = gain(0);
  const bus = gain(0.9);
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -19;
  compressor.knee.value = 16;
  compressor.ratio.value = 3.5;
  compressor.attack.value = 0.008;
  compressor.release.value = 0.22;
  bus.connect(compressor);
  compressor.connect(master);
  master.connect(ctx.destination);

  // Seeded noise avoids network requests and makes the source repeatable.
  let seed = 723_981;
  const random = () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 4_294_967_296;
  };
  const noiseBuffer = ctx.createBuffer(
    1,
    Math.floor(ctx.sampleRate * 3),
    ctx.sampleRate,
  );
  const data = noiseBuffer.getChannelData(0);
  let smooth = 0;
  for (let i = 0; i < data.length; i++) {
    const white = random() * 2 - 1;
    smooth = 0.82 * smooth + 0.18 * white;
    data[i] = white * 0.65 + smooth * 0.6;
  }
  const noise = (dest: AudioNode) => {
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer;
    source.loop = true;
    source.connect(dest);
    source.start();
  };
  const osc = (type: OscillatorType, frequency: number, dest: AudioNode, wave?: PeriodicWave) => {
    const source = ctx.createOscillator();
    if (wave) {
      source.setPeriodicWave(wave);
    } else {
      source.type = type;
    }
    source.frequency.value = frequency;
    source.connect(dest);
    source.start();
    return source;
  };

  // Twin-rotor exhaust pulses: two firings per output-shaft revolution.
  // An intentionally soft harmonic series keeps it raspy without a piercing sawtooth.
  const real = new Float32Array(20),
    imag = new Float32Array(20);
  for (let k = 1; k < 20; k++) {
    imag[k] =
      (Math.exp(-k * 0.11) / Math.pow(k, 0.85)) * (k % 3 === 0 ? 0.6 : 1);
  }
  const rotaryWave = ctx.createPeriodicWave(real, imag);
  const engineGain = gain(0);
  const engineLow = filter("lowpass", 1200, 0.5);
  const engineHigh = filter("highpass", 43, 0.7);
  engineGain.connect(engineLow);
  engineLow.connect(engineHigh);
  engineHigh.connect(bus);
  const exhaustMix = gain(0.78);
  exhaustMix.connect(engineGain);
  const exhaust = osc("sine", 32, exhaustMix, rotaryWave);
  const bodyMix = gain(0.32);
  bodyMix.connect(engineGain);
  const bodyTone = osc("triangle", 16, bodyMix);
  const harmonicMix = gain(0.16);
  harmonicMix.connect(engineGain);
  const harmonic = osc("sine", 96, harmonicMix);
  const burbleDepth = gain(0.009);
  const burble = osc("sine", 10.5, burbleDepth);
  burbleDepth.connect(engineGain.gain);

  const raspGain = gain(0);
  const raspFilter = filter("bandpass", 650, 0.55);
  noise(raspFilter);
  raspFilter.connect(raspGain);
  raspGain.connect(bus);
  const whineGain = gain(0);
  const whine = osc("sine", 180, whineGain);
  whineGain.connect(bus);

  // Rubber scrub is wideband; a restrained pair of partials adds the pitch of a slide.
  const tireGain = gain(0);
  const tireFilter = filter("bandpass", 1100, 0.8);
  noise(tireFilter);
  tireFilter.connect(tireGain);
  tireGain.connect(bus);
  const squealGain = gain(0);
  const squealA = osc("sine", 880, squealGain);
  const squealBMix = gain(0.36);
  squealBMix.connect(squealGain);
  const squealB = osc("sine", 1150, squealBMix);
  squealGain.connect(bus);
  const rollGain = gain(0);
  const rollFilter = filter("lowpass", 260, 0.6);
  noise(rollFilter);
  rollFilter.connect(rollGain);
  rollGain.connect(bus);

  const hitGain = gain(0);
  const hitLow = filter("lowpass", 900, 0.55);
  noise(hitLow);
  hitLow.connect(hitGain);
  hitGain.connect(bus);
  const thudGain = gain(0);
  const thud = osc("sine", 68, thudGain);
  thudGain.connect(bus);

  // Short, dark room impulse with early concrete reflections; no runaway feedback.
  const room = ctx.createConvolver();
  const impulse = ctx.createBuffer(
    2,
    Math.floor(ctx.sampleRate * 0.64),
    ctx.sampleRate,
  );
  for (let ch = 0; ch < 2; ch++) {
    const d = impulse.getChannelData(ch);
    let low = 0;
    for (let i = 0; i < d.length; i++) {
      low = low * 0.73 + (random() * 2 - 1) * 0.27;
      const t = i / ctx.sampleRate;
      d[i] = low * Math.exp(-t * 9.5) * Math.min(1, t * 90);
    }
    for (const [time, level] of [
      [0.043, 0.32],
      [0.079, 0.19],
      [0.119, 0.11],
    ]) {
      d[Math.floor((time + ch * 0.004) * ctx.sampleRate)] += level;
    }
  }
  room.buffer = impulse;
  const wet = gain(0.13);
  bus.connect(room);
  room.connect(wet);
  wet.connect(compressor);
  return {
    context: ctx,
    master,
    engineGain,
    engineLow,
    exhaust,
    bodyTone,
    harmonic,
    burbleDepth,
    burble,
    raspGain,
    raspFilter,
    whineGain,
    whine,
    tireGain,
    tireFilter,
    squealGain,
    squealA,
    squealB,
    rollGain,
    hitGain,
    thudGain,
    thud,
  };
}

export class GarageAudio {
  declare graph: AudioGraph | null;
  declare muted: boolean;
  declare paused: boolean;
  declare elapsed: number;
  declare lastImpact: number;
  declare lastImpactTime: number;
  declare lastGear: number;
  declare shiftDip: number;
  declare rpm: number;
  constructor() {
    this.graph = null;
    this.muted = false;
    this.paused = true;
    this.elapsed = 0;
    this.lastImpact = 0;
    this.lastImpactTime = -10;
    this.lastGear = 0;
    this.shiftDip = 0;
    this.rpm = 950;
  }

  async start() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) {
      return false;
    }
    try {
      if (!this.graph) {
        const context = new AudioContext({ latencyHint: "interactive" });
        try {
          this.graph = buildGraph(context);
        } catch (error) {
          context.close().catch(() => {});
          throw error;
        }
      }
      const { context } = this.graph;
      if (context.state === "suspended") {
        await context.resume();
      }
      this.applyMaster();
      return context.state === "running";
    } catch {
      return false;
    }
  }

  applyMaster() {
    const graph = this.graph;
    if (!graph || graph.context.state !== "running") {
      return;
    }
    const time = graph.context.currentTime;
    const gain = graph.master.gain;
    gain.cancelScheduledValues(time);
    gain.setValueAtTime(gain.value, time);
    gain.linearRampToValueAtTime(
      this.muted || this.paused ? 0 : 0.72,
      time + 0.035,
    );
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.applyMaster();
  }

  setPaused(paused: boolean) {
    if (this.paused === paused) {
      return;
    }
    this.paused = paused;
    this.applyMaster();
  }

  update(dt: number, state: AudioCarState, input: Pick<DrivingInput, "throttle">) {
    dt = clamp(dt, 0, 0.1);
    this.elapsed += dt;
    const graph = this.graph;
    if (this.paused || !graph || graph.context.state !== "running") {
      return;
    }
    const now = graph.context.currentTime;
    const set = (param: AudioParam, target: number, smoothing = 0.045) =>
      param.setTargetAtTime(target, now, smoothing);
    const throttle = clamp(finite(input.throttle), 0, 1);
    const speed = clamp(Math.abs(finite(state.speed)), 0, 60);
    const skid = clamp(finite(state.skid), 0, 1);
    const rawRpm = clamp(finite(state.rpm, 950), 800, 9000);
    this.rpm += (rawRpm - this.rpm) * (1 - Math.exp(-dt * 18));
    const rev = (this.rpm - 800) / 8200;
    const hz = this.rpm / 30;
    const gear = finite(state.gear);
    if (gear !== this.lastGear && this.lastGear > 0 && gear > 0) {
      this.shiftDip = 0.1;
    }
    this.lastGear = gear;
    this.shiftDip = Math.max(0, this.shiftDip - dt);
    const dip = this.shiftDip > 0 ? 0.68 : 1;
    set(graph.exhaust.frequency, hz, 0.025);
    set(graph.bodyTone.frequency, hz * 0.5, 0.035);
    set(graph.harmonic.frequency, hz * 3.002, 0.025);
    set(graph.engineGain.gain, (0.085 + throttle * 0.075 + rev * 0.035) * dip);
    set(graph.engineLow.frequency, 670 + rev * 1950 + throttle * 650);
    set(graph.burble.frequency, 8 + rev * 12);
    set(graph.burbleDepth.gain, (0.006 + throttle * 0.004) * (1 - rev * 0.5));
    set(graph.raspFilter.frequency, 380 + rev * 1100);
    set(
      graph.raspGain.gain,
      (0.014 + throttle * 0.044) * (0.35 + rev * 0.65) * dip,
    );
    set(graph.whine.frequency, 160 + rev * 760);
    set(graph.whineGain.gain, throttle * throttle * rev * 0.009);
    const scrub = skid * Math.min(1, speed / 4);
    set(graph.tireFilter.frequency, 850 + speed * 14 + scrub * 200, 0.09);
    set(graph.tireGain.gain, Math.pow(scrub, 1.25) * 0.13, 0.06);
    set(graph.squealGain.gain, Math.pow(scrub, 1.8) * 0.018, 0.065);
    set(
      graph.squealA.frequency,
      760 + speed * 9 + scrub * 110 + Math.sin(this.elapsed * 13) * 16,
      0.055,
    );
    set(graph.squealB.frequency, 1040 + speed * 11 + scrub * 100, 0.07);
    set(graph.rollGain.gain, Math.min(0.035, speed * 0.0013));
    const impact = Math.max(0, finite(state.collisionImpulse));
    if (
      impact > 1.15 &&
      (this.lastImpact < 0.4 || impact > this.lastImpact + 1.5) &&
      this.elapsed - this.lastImpactTime > 0.16
    ) {
      this.lastImpactTime = this.elapsed;
      const level = clamp(impact / 12, 0.15, 0.85);
      graph.hitGain.gain.cancelScheduledValues(now);
      graph.hitGain.gain.setValueAtTime(0, now);
      graph.hitGain.gain.linearRampToValueAtTime(level * 0.34, now + 0.004);
      graph.hitGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
      graph.hitGain.gain.setValueAtTime(0, now + 0.21);
      graph.thudGain.gain.cancelScheduledValues(now);
      graph.thudGain.gain.setValueAtTime(level * 0.2, now);
      graph.thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
      graph.thudGain.gain.setValueAtTime(0, now + 0.25);
      set(graph.thud.frequency, 48 + level * 35, 0.008);
    }
    this.lastImpact = impact;
  }
}
