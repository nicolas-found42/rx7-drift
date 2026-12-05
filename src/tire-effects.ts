import type { Scene } from "three";
import type { DriftPhysics, GroundPoint } from "./physics.ts";
import type { ThreeRuntime } from "./three.ts";

interface SmokeParticle extends GroundPoint {
  life: number;
  y: number;
  vx: number;
  vz: number;
  size: number;
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

export function createTireEffects(THREE: ThreeRuntime, scene: Scene, initialSeed: number) {
  // Bounded geometry pools: skid marks and smoke never create unbounded objects.
  const maxSkids = 1800,
    skidPositions = new Float32Array(maxSkids * 18),
    skidGeo = new THREE.BufferGeometry();
  skidGeo.setAttribute(
    "position",
    new THREE.BufferAttribute(skidPositions, 3).setUsage(
      THREE.DynamicDrawUsage,
    ),
  );
  skidGeo.setDrawRange(0, 0);
  const skidMesh = new THREE.Mesh(
    skidGeo,
    new THREE.MeshBasicMaterial({
      color: 0x10_1a_1e,
      transparent: true,
      opacity: 0.51,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    }),
  );
  skidMesh.name = "Tire tracks";
  skidMesh.frustumCulled = false;
  scene.add(skidMesh);
  let skidIndex = 0,
    skidCount = 0,
    lastTire: Array<GroundPoint | null> = [null, null],
    skidSampleDue = false,
    skidsDirty = false;
  function addSkid(a: GroundPoint, b: GroundPoint, width: number) {
    const dx = b.x - a.x,
      dz = b.z - a.z,
      len = Math.hypot(dx, dz);
    if (len < 0.035 || len > 2.5) {
      return;
    }
    const nx = (-dz / len) * width,
      nz = (dx / len) * width,
      i = skidIndex * 18,
      y = 0.024;
    skidPositions.set(
      [
        a.x + nx,
        y,
        a.z + nz,
        a.x - nx,
        y,
        a.z - nz,
        b.x + nx,
        y,
        b.z + nz,
        b.x + nx,
        y,
        b.z + nz,
        a.x - nx,
        y,
        a.z - nz,
        b.x - nx,
        y,
        b.z - nz,
      ],
      i,
    );
    skidIndex = (skidIndex + 1) % maxSkids;
    skidCount = Math.min(skidCount + 1, maxSkids);
    skidGeo.setDrawRange(0, skidCount * 6);
    skidsDirty = true;
  }
  const smokeCount = 112,
    smokeGeo = new THREE.BufferGeometry(),
    smokePos = new Float32Array(smokeCount * 3),
    smokeAlpha = new Float32Array(smokeCount),
    smokeSize = new Float32Array(smokeCount),
    smokeAttributes = [
      new THREE.BufferAttribute(smokePos, 3),
      new THREE.BufferAttribute(smokeAlpha, 1),
      new THREE.BufferAttribute(smokeSize, 1),
    ],
    smokeData: Array<SmokeParticle> = [];
  for (let i = 0; i < smokeCount; i++) {
    smokeData.push({
      life: 0,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vz: 0,
      size: 0,
    });
  }
  for (const [i, name] of ["position", "aAlpha", "aSize"].entries()) {
    smokeGeo.setAttribute(name, smokeAttributes[i].setUsage(THREE.DynamicDrawUsage));
  }
  smokeGeo.setDrawRange(0, 0);
  const smokeMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: { uScale: { value: 1 }, uPixelRatio: { value: 1 } },
    vertexShader: `attribute float aAlpha;attribute float aSize;uniform float uScale;uniform float uPixelRatio;varying float vAlpha;void main(){vAlpha=aAlpha;vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;gl_PointSize=clamp(aSize*uScale/-p.z,1.,240.)*uPixelRatio;}`,
    fragmentShader: `varying float vAlpha;void main(){float d=length(gl_PointCoord-.5)*2.;float a=pow(max(0.,1.-d*d),2.)*vAlpha;gl_FragColor=vec4(.64,.71,.72,a);}`,
  });
  const smoke = new THREE.Points(smokeGeo, smokeMat);
  smoke.name = "Tire smoke";
  smoke.frustumCulled = false;
  smoke.onBeforeRender = (renderer) => {
    // The shader computes point size in CSS pixels, but WebGL draws in buffer pixels.
    const pixelRatio = renderer.getPixelRatio();
    smokeMat.uniforms.uScale.value = renderer.domElement.height / pixelRatio;
    smokeMat.uniforms.uPixelRatio.value = pixelRatio;
  };
  scene.add(smoke);
  let smokeNext = 0,
    smokeEmit = 0,
    smokeDirty = false,
    seed = initialSeed;

  function random() {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 4_294_967_296;
  }
  function step(dt: number, physics: DriftPhysics) {
    const skid = physics.skid > 0.18 && physics.speed > 2.5;
    const haze = clamp((Math.abs(physics.rearSlip) - 0.12) * 2.1, 0, 0.65);
    // Sample the 120 Hz simulation at 60 Hz, regardless of presentation cadence.
    skidSampleDue = !skidSampleDue;
    if (!skid) {
      lastTire[0] = lastTire[1] = null;
    }
    if (skid) {
      const s = Math.sin(physics.heading),
        c = Math.cos(physics.heading);
      const tires = [
        {
          x: physics.x - c * 0.79 - s * 1.225,
          z: physics.z + s * 0.79 - c * 1.225,
        },
        {
          x: physics.x + c * 0.79 - s * 1.225,
          z: physics.z - s * 0.79 - c * 1.225,
        },
      ];
      if (!skidSampleDue) {
        for (let i = 0; i < tires.length; i++) {
          const previous = lastTire[i];
          if (previous) {
            addSkid(previous, tires[i], 0.112);
          }
          lastTire[i] = tires[i];
        }
      }

      smokeEmit += dt * (12 + physics.skid * 26 + haze * 24);
      while (smokeEmit > 1) {
        smokeEmit--;
        const p = smokeData[smokeNext++ % smokeCount],
          t = tires[smokeNext % 2];
        p.life = 1.25 + haze * 0.45;
        p.x = t.x;
        p.z = t.z;
        p.y = 0.23;
        p.vx = physics.vx * 0.08 + (random() - 0.5) * 0.35;
        p.vz = physics.vz * 0.08 + (random() - 0.5) * 0.35;
        p.size = 0.28;
      }
    }
    for (let i = 0; i < smokeCount; i++) {
      const p = smokeData[i];
      if (p.life > 0) {
        smokeDirty = true;
        p.life = Math.max(0, p.life - dt);
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        p.y += dt * 0.3;
        p.size += dt * 0.68;
      }
    }
  }

  function flush() {
    if (skidsDirty) {
      skidGeo.attributes.position.needsUpdate = true;
      skidsDirty = false;
    }
    if (!smokeDirty) {
      return;
    }
    smokeDirty = false;
    let active = 0;
    for (const p of smokeData) {
      if (p.life > 0) {
        smokePos[active * 3] = p.x;
        smokePos[active * 3 + 1] = p.y;
        smokePos[active * 3 + 2] = p.z;
        smokeAlpha[active] = Math.min(1, p.life) * 0.27;
        smokeSize[active] = p.size;
        active++;
      }
    }
    smokeAlpha.fill(0, active, smokeGeo.drawRange.count);
    smokeGeo.setDrawRange(0, active);
    if (active > 0) {
      for (const attribute of smokeAttributes) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, active * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
  }

  function reset() {
    skidCount = skidIndex = smokeNext = smokeEmit = 0;
    skidGeo.setDrawRange(0, 0);
    lastTire = [null, null];
    smokeAlpha.fill(0, 0, smokeGeo.drawRange.count);
    smokeGeo.setDrawRange(0, 0);
    smokeDirty = false;
    for (const particle of smokeData) {
      particle.life = 0;
    }
    seed = initialSeed;
    skidSampleDue = false;
  }

  return { objects: [skidMesh, smoke], reset, step, flush };
}
