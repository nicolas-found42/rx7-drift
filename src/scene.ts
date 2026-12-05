import type { Material } from "three";
import type { CollisionBox } from "./physics.ts";
import type { MaterialMesh, ThreeRuntime } from "./three.ts";
import { require2DContext } from "./canvas.ts";
import { isSingleMaterialMesh } from "./three.ts";
import { mergeMeshGeometry } from "./mesh-merge.ts";
import { createRX7 } from "./rx7.ts";
import { createParkedCar } from "./parked-car.ts";
import { practiceCourse } from "./rules.ts";
import { createRenderPass } from "./render.ts";
import { createTireEffects } from "./tire-effects.ts";

export interface GarageObstacle extends CollisionBox {
  height: number;
  type: string;
}

export const WIDTH = 76;
export const LENGTH = 92;
const TAU = Math.PI * 2;

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

export function createGarageScene(THREE: ThreeRuntime, view: HTMLCanvasElement) {
  const W = WIDTH;
  const L = LENGTH;
  let seed = 16_307;
  function rnd() {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 4_294_967_296;
  }
  const renderer = new THREE.WebGLRenderer({
    canvas: view,
    antialias: true,
    powerPreference: "high-performance",
    alpha: false,
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#111a23");
  scene.fog = new THREE.FogExp2("#17232b", 0.0115);
  const camera = new THREE.PerspectiveCamera(
    59,
    innerWidth / innerHeight,
    0.12,
    210,
  );
  const environment = new THREE.Group();
  scene.add(environment);
  const obstacles: Array<GarageObstacle> = [];
  const mats = {
    concrete: new THREE.MeshStandardMaterial({
      color: 0x74_7e_81,
      roughness: 0.88,
    }),
    dark: new THREE.MeshStandardMaterial({
      color: 0x22_2c_32,
      roughness: 0.78,
    }),
    wall: new THREE.MeshStandardMaterial({
      color: 0x7c_83_81,
      roughness: 0.9,
    }),
    red: new THREE.MeshStandardMaterial({
      color: 0xa8_3a_30,
      roughness: 0.7,
    }),
    yellow: new THREE.MeshStandardMaterial({
      color: 0xe3_b7_43,
      roughness: 0.65,
    }),
    metal: new THREE.MeshStandardMaterial({
      color: 0x52_5b_60,
      metalness: 0.65,
      roughness: 0.4,
    }),
    white: new THREE.MeshStandardMaterial({
      color: 0xae_b7_b4,
      roughness: 0.65,
    }),
    black: new THREE.MeshStandardMaterial({
      color: 0x11_19_1c,
      roughness: 0.75,
    }),
    light: new THREE.MeshBasicMaterial({
      color: 0xe7_f9_e7,
      toneMapped: false,
    }),
    teal: new THREE.MeshBasicMaterial({
      color: 0x8d_e1_d9,
      toneMapped: false,
    }),
    neon: new THREE.MeshBasicMaterial({
      color: 0xff_58_3f,
      toneMapped: false,
    }),
  };
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  function box(
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    material: Material,
    shadow = false,
    parent = environment,
  ) {
    const m = new THREE.Mesh(boxGeo, material);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.castShadow = shadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  function obstacle(x: number, z: number, hx: number, hz: number, height = 6.8, type = "solid") {
    const o = { x, z, hx, hz, height, type };
    obstacles.push(o);
    return o;
  }
  function texture(c: HTMLCanvasElement) {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
    return t;
  }
  function textTexture(
    title: string,
    subtitle: string,
    bg = "#17262c",
    fg = "#f2f0df",
    wide = 1024,
  ) {
    const c = canvas(wide, 256),
      g = require2DContext(c);
    g.fillStyle = bg;
    g.fillRect(0, 0, wide, 256);
    g.strokeStyle = "#ffffff2c";
    g.lineWidth = 3;
    g.strokeRect(12, 12, wide - 24, 232);
    g.textBaseline = "middle";
    g.fillStyle = fg;
    g.font = "bold 100px Arial, sans-serif";
    g.fillText(title, 45, 101);
    g.font = "24px Arial, sans-serif";
    g.fillStyle = "#d5ded7";
    g.fillText(subtitle, 49, 194);
    return texture(c);
  }
  function sign(
    title: string, sub: string, x: number, y: number, z: number, w: number, h: number,
    ry = 0, bg?: string, fg?: string,
  ) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        map: textTexture(title, sub, bg, fg),
        toneMapped: true,
        side: THREE.FrontSide,
      }),
    );
    m.position.set(x, y, z);
    m.rotation.y = ry;
    environment.add(m);
    return m;
  }

  // Painted, stained concrete: the parking paint is part of the floor, preventing z fighting.
  const floorCanvas = canvas(2048, 2048),
    fg = require2DContext(floorCanvas);
  const pixels = fg.createImageData(2048, 2048);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const v = 76 + rnd() * 13;
    pixels.data[i] = v;
    pixels.data[i + 1] = v + 7;
    pixels.data[i + 2] = v + 10;
    pixels.data[i + 3] = 255;
  }
  fg.putImageData(pixels, 0, 0);
  const fx = (x: number) => (x / W + 0.5) * 2048,
    fz = (z: number) => (z / L + 0.5) * 2048;
  function floorRect(x: number, z: number, w: number, l: number, color: string) {
    fg.fillStyle = color;
    fg.fillRect(fx(x - w / 2), fz(z - l / 2), (w / W) * 2048, (l / L) * 2048);
  }
  for (let i = 0; i < 380; i++) {
    const x = rnd() * 2048,
      y = rnd() * 2048,
      r = 20 + rnd() * 150;
    const grad = fg.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(
      0,
      i % 3 ? "rgba(14,22,27,.12)" : "rgba(140,151,145,.08)",
    );
    grad.addColorStop(1, "rgba(20,25,28,0)");
    fg.fillStyle = grad;
    fg.fillRect(x - r, y - r, r * 2, r * 2);
  }
  fg.strokeStyle = "#2630386b";
  fg.lineWidth = 1.3;
  for (let x = -36; x < 38; x += 6) {
    fg.beginPath();
    fg.moveTo(fx(x), 0);
    fg.lineTo(fx(x), 2048);
    fg.stroke();
  }
  for (let z = -42; z < 46; z += 6) {
    fg.beginPath();
    fg.moveTo(0, fz(z));
    fg.lineTo(2048, fz(z));
    fg.stroke();
  }
  for (const s of [-1, 1]) {
    for (let z = -38; z <= 38; z += 5.8) {
      floorRect(s * 31.5, z, 11, 0.1, "#b7b9a59e");
      fg.save();
      fg.translate(fx(s * 35), fz(z + 2.7));
      fg.rotate((s * Math.PI) / 2);
      fg.fillStyle = "#bfc2a97a";
      fg.font = "bold 22px Arial";
      fg.textAlign = "center";
      fg.fillText(
        String(Math.round((z + 38) / 5.8) + 1).padStart(2, "0"),
        0,
        0,
      );
      fg.restore();
    }
    floorRect(s * 26, -0.3, 0.11, 81, "#d3c492b5");
  }
  for (const z of [-40, 40]) {
    floorRect(0, z, 51, 0.12, "#c5c1a49c");
    for (let x = -24; x < 25; x += 1.7) {
      fg.save();
      fg.translate(fx(x), fz(z));
      fg.rotate(-0.6);
      fg.fillStyle = "#bb8c484b";
      fg.fillRect(-2, -34, 4, 68);
      fg.restore();
    }
  }
  function arrow(x: number, z: number, angle: number) {
    fg.save();
    fg.translate(fx(x), fz(z));
    fg.rotate(angle);
    fg.fillStyle = "#c0c8b7b0";
    fg.beginPath();
    fg.moveTo(0, -42);
    fg.lineTo(24, -12);
    fg.lineTo(7, -12);
    fg.lineTo(7, 37);
    fg.lineTo(-7, 37);
    fg.lineTo(-7, -12);
    fg.lineTo(-24, -12);
    fg.closePath();
    fg.fill();
    fg.restore();
  }
  arrow(-16, -14, Math.PI);
  arrow(-16, 21, Math.PI);
  arrow(16, 14, 0);
  arrow(16, -21, 0);
  arrow(0, 32, Math.PI / 2);
  arrow(0, -32, -Math.PI / 2);
  fg.save();
  fg.translate(fx(-16), fz(-37));
  fg.rotate(Math.PI);
  fg.textAlign = "center";
  fg.fillStyle = "#c7c7ae83";
  fg.font = "bold 57px Arial";
  fg.fillText("SLOW", 0, 0);
  fg.restore();
  // Existing rubber makes the garage feel used, without obscuring current tracks.
  for (let k = 0; k < 18; k++) {
    fg.strokeStyle = `rgba(12,19,21,${0.06 + rnd() * 0.07})`;
    fg.lineWidth = 2 + rnd() * 3;
    fg.beginPath();
    fg.ellipse(
      fx((rnd() - 0.5) * 6),
      fz((rnd() - 0.5) * 10),
      190 + rnd() * 220,
      240 + rnd() * 220,
      (rnd() - 0.5) * 0.2,
      rnd() * 6,
      TAU,
    );
    fg.stroke();
  }
  const floorMap = texture(floorCanvas);
  const bumpC = canvas(256, 256),
    bc = require2DContext(bumpC),
    bi = bc.createImageData(256, 256);
  for (let i = 0; i < bi.data.length; i += 4) {
    const v = 90 + rnd() * 70;
    bi.data[i] = bi.data[i + 1] = bi.data[i + 2] = v;
    bi.data[i + 3] = 255;
  }
  bc.putImageData(bi, 0, 0);
  const bump = new THREE.CanvasTexture(bumpC);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(28, 34);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(W, L),
    new THREE.MeshStandardMaterial({
      map: floorMap,
      roughness: 0.61,
      metalness: 0.18,
      bumpMap: bump,
      bumpScale: 0.022,
      envMapIntensity: 0.45,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  environment.add(floor);

  // Low concrete parapets, open slats and a Tokyo skyline beyond the structure.
  for (const s of [-1, 1]) {
    box(s * 38, 1.0, 0, 0.6, 2, L, mats.wall);
    box(s * 37.65, 0.67, 0, 0.035, 0.4, L, mats.red);
    box(s * 38, 5.85, 0, 0.6, 1.9, L, mats.concrete);
    box(s * 37.7, 2.04, 0, 0.7, 0.18, L, mats.dark);
    for (let z = -44; z <= 44; z += 4) {
      box(s * 38, 3.4, z, 0.2, 2.8, 0.16, mats.metal);
    }
    box(0, 1, s * 46, W, 2, 0.6, mats.wall);
    box(0, 5.8, s * 46, W, 2, 0.6, mats.concrete);
    box(0, 0.68, s * 45.68, W, 0.42, 0.035, mats.red);
    box(0, 2.05, s * 46, W, 0.17, 0.6, mats.dark);
    for (let x = -36; x <= 36; x += 4) {
      box(x, 3.45, s * 46, 0.16, 2.8, 0.2, mats.metal);
    }
    obstacle(s * 38.1, 0, 0.5, L / 2 + 1, 6.8, "wall");
    obstacle(0, s * 46.1, W / 2 + 1, 0.5, 6.8, "wall");
  }
  const cityMat = new THREE.MeshBasicMaterial({ color: 0x15_21_2c });
  const cityWindow = new THREE.MeshBasicMaterial({
    color: 0x72_94_99,
    toneMapped: false,
  });
  for (let i = 0; i < 35; i++) {
    const s = i % 2 ? 1 : -1,
      x = s * (47 + rnd() * 23),
      z = -60 + rnd() * 120,
      h = 9 + rnd() * 32,
      w = 4 + rnd() * 9;
    box(x, h / 2 - 6, z, w, h, 7, cityMat);
    for (let r = 0; r < 5; r++) {
      box(
        x - s * (w / 2 + 0.02),
        3 + r * 2.5,
        z,
        0.025,
        0.35,
        3 + rnd() * 2,
        cityWindow,
      );
    }
  }
  box(7, 11, 65, 5, 28, 7, cityMat);
  sign(
    "東京",
    "TOKYO · NIGHT SERVICE",
    7,
    7,
    61.4,
    4.5,
    1.1,
    Math.PI,
    "#19313b",
    "#76d9e0",
  );
  // Ceiling and utility lines.
  box(0, 7.15, 0, W, 0.55, L, mats.dark);
  for (let z = -40; z <= 40; z += 16) {
    box(0, 6.65, z, W, 0.55, 0.85, mats.concrete);
  }
  for (const x of [-25, 0, 25]) {
    box(x, 6.57, 0, 0.48, 0.38, L, mats.concrete);
  }
  for (const x of [-33, -32.65]) {
    const pipe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.075, L, 8),
      mats.red,
    );
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(x, 6.25, 0);
    environment.add(pipe);
  }
  for (let z = -40; z < 45; z += 8) {
    box(-32.8, 6.15, z, 1.2, 0.08, 0.08, mats.metal);
  }

  // Pillars and protectors, with painted hazard bands and large wayfinding numbers.
  const hc = canvas(128, 256),
    hg = require2DContext(hc);
  hg.fillStyle = "#c9a84a";
  hg.fillRect(0, 0, 128, 256);
  hg.fillStyle = "#222d2e";
  for (let j = -256; j < 400; j += 75) {
    hg.beginPath();
    hg.moveTo(0, j);
    hg.lineTo(128, j + 108);
    hg.lineTo(128, j + 143);
    hg.lineTo(0, j + 35);
    hg.fill();
  }
  const hazard = new THREE.MeshStandardMaterial({
    map: texture(hc),
    roughness: 0.72,
  });
  let columnNo = 0;
  function column(x: number, z: number) {
    box(x, 3.35, z, 1.35, 6.7, 1.35, mats.concrete, true);
    box(x, 0.65, z, 1.43, 1.3, 1.43, hazard);
    box(x, 1.48, z, 1.39, 0.24, 1.39, mats.red);
    for (const s of [-1, 1]) {
      sign(
        "B2",
        String(++columnNo).padStart(2, "0") + " / SHUTO",
        x,
        3.1,
        z + s * 0.683,
        1.1,
        0.63,
        s < 0 ? Math.PI : 0,
        "#a93d34",
        "#e9e8d7",
      );
    }
    obstacle(x, z, 0.74, 0.74, 6.8, "column");
  }
  for (const x of [-28, 28]) {
    for (const z of [-29, 0, 29]) {
      column(x, z);
    }
  }
  // A protected island gives the player something to link long slides around.
  box(0, 0.14, 0, 10.6, 0.28, 29.2, mats.dark, true);
  box(0, 0.3, 0, 9.9, 0.16, 28.5, mats.concrete);
  for (const x of [-5.2, 5.2]) {
    box(x, 0.24, 0, 0.15, 0.16, 29, mats.yellow);
  }
  for (const z of [-14.5, 14.5]) {
    box(0, 0.24, z, 10.4, 0.16, 0.15, mats.yellow);
  }
  obstacle(0, 0, 5.36, 14.7, 0.4, "island");
  for (const z of [-12, 0, 12]) {
    column(0, z);
  }
  for (const x of [-3.1, 3.1]) {
    box(x, 0.55, 0, 0.3, 0.6, 21, mats.metal);
    box(x, 0.8, 0, 0.55, 0.08, 21, mats.white);
  }
  // Strong visual landmark at the far end.
  box(2, 4.25, 44.9, 20, 3.3, 0.35, mats.dark);
  sign(
    "SHUTO PARKING",
    "首都パーキング  /  TOKYO  /  B2",
    2,
    4.25,
    44.69,
    19.5,
    3,
    Math.PI,
    "#242f34",
    "#e0e4d9",
  );
  box(2, 5.96, 44.63, 19.8, 0.07, 0.08, mats.neon);
  sign(
    "出口  EXIT →",
    "KEEP LEFT  /  徐行",
    -18,
    5.5,
    8,
    7.6,
    1.4,
    Math.PI,
    "#1f4b44",
    "#e2edcf",
  );
  box(-21.1, 6.25, 8, 0.07, 1.3, 0.07, mats.metal);
  box(-14.9, 6.25, 8, 0.07, 1.3, 0.07, mats.metal);
  sign(
    "B2",
    "AFTER HOURS / 24H",
    -36.95,
    4,
    -21,
    4.5,
    2.2,
    Math.PI / 2,
    "#a5322d",
    "#f0e6d6",
  );
  sign(
    "P  24H",
    "SHUTO PARKING",
    36.95,
    4,
    16,
    4.5,
    2.2,
    -Math.PI / 2,
    "#1c454b",
    "#b6eeeb",
  );
  sign(
    "NO LIMIT.",
    "FIND YOUR OWN LINE.",
    -6,
    3.8,
    -45.65,
    10,
    2,
    0,
    "#27343b",
    "#c8d3c9",
  );

  // Fixtures are steady: no random light modulation or animated emissive flicker.
  const lightPositions = [];
  for (const x of [-16, 16]) {
    for (let z = -36; z <= 36; z += 12) {
      box(x, 6.43, z, 4.1, 0.16, 0.55, mats.black);
      box(x, 6.32, z, 3.8, 0.055, 0.28, mats.light);
      lightPositions.push([x, z]);
    }
  }
  const hemi = new THREE.HemisphereLight(0xc6_e2_ec, 0x49_4b_46, 2.05);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xdd_ee_e3, 2.7);
  sun.position.set(-14, 24, -10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 80;
  sun.shadow.camera.left = -19;
  sun.shadow.camera.right = 19;
  sun.shadow.camera.top = 23;
  sun.shadow.camera.bottom = -23;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.025;
  sun.shadow.radius = 2;
  scene.add(sun);
  scene.add(sun.target);
  // The ceiling is excluded from the overhead fill shadow so interior objects stay lit.
  for (const p of [
    [-16, -23],
    [16, 23],
  ]) {
    const light = new THREE.PointLight(0xe5_ed_da, 62, 40, 2);
    light.position.set(p[0], 5.7, p[1]);
    scene.add(light);
  }
  const redLight = new THREE.PointLight(0xff_4b_32, 50, 22, 2);
  redLight.position.set(-34, 3, -20);
  scene.add(redLight);
  const tealLight = new THREE.PointLight(0x69_d9_e4, 55, 23, 2);
  tealLight.position.set(34, 3, 17);
  scene.add(tealLight);
  // A garage-shaped reflection environment puts fluorescent strips across the curved paint.
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x4f_5c_66);
  const epanel = (x: number, y: number, z: number, sx: number, sy: number, sz: number, col: number) => {
    const m = new THREE.Mesh(
      boxGeo,
      new THREE.MeshBasicMaterial({ color: col, toneMapped: false }),
    );
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    envScene.add(m);
  };
  epanel(0, -8, 0, 40, 1, 40, 0x17_20_27);
  epanel(0, 8, 0, 40, 1, 40, 0x42_4e_55);
  for (const x of [-7, 1, 7]) {
    epanel(x, 7, -2, 1, 0.1, 12, 0xf2_ff_e9);
    epanel(x, 6, 9, 1, 0.1, 4, 0xe2_e8_db);
  }
  epanel(-10, 1, 0, 0.1, 2, 15, 0xa3_42_34);
  epanel(10, 2, 0, 0.1, 2, 12, 0x6c_a7_b7);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(envScene, 0.025, 0.1, 80).texture;
  pmrem.dispose();

  // Small peripheral props and parked vehicles keep the driving lanes clear.
  function cone(x: number, z: number) {
    box(x, 0.04, z, 0.55, 0.08, 0.55, mats.black, true);
    const g = new THREE.ConeGeometry(0.2, 0.65, 12);
    const cone = new THREE.Mesh(g, mats.red);
    cone.position.set(x, 0.38, z);
    environment.add(cone);
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.135, 0.12, 12),
      mats.white,
    );
    band.position.set(x, 0.4, z);
    environment.add(band);
  }
  for (const x of [-6.2, 6.2]) {
    for (const z of [-15.6, 15.6]) {
      cone(x, z);
    }
  }
  function parked(x: number, z: number, color: number, heading: number) {
    const group = createParkedCar(THREE, color);
    group.position.set(x, 0, z);
    group.rotation.y = heading;
    environment.add(group);
    obstacle(x, z, 2.3, 1.02, 1.5, "parked");
  }
  parked(-32.1, 32.2, 0x56_65_78, Math.PI / 2);
  parked(-32.1, -8.3, 0x33_3b_3c, Math.PI / 2);
  parked(32.1, -31.2, 0x96_9d_99, -Math.PI / 2);
  parked(32.1, 9.3, 0x27_3f_56, -Math.PI / 2);
  // Service corner: illuminated vending machine and a roller door.
  box(34.7, 1.35, 39, 1.2, 2.7, 1.05, mats.red, true);
  sign(
    "DRINKS",
    "つめたい / COLD",
    34.7,
    1.8,
    38.46,
    1.05,
    0.9,
    Math.PI,
    "#a6d9cf",
    "#17332d",
  );
  box(34.7, 0.8, 38.43, 0.7, 0.35, 0.04, mats.black);
  box(36.2, 1, 39, 1.05, 2, 0.8, mats.metal);
  obstacle(34.7, 39, 0.65, 0.58, 2.7, "vending");
  obstacle(36.2, 39, 0.57, 0.45, 2, "cabinet");
  box(-30, 2.7, -45.55, 9, 5.4, 0.1, mats.metal);
  for (let y = 0.4; y < 5.3; y += 0.27) {
    box(-30, y, -45.47, 8.8, 0.028, 0.05, mats.dark);
  }

  // Combine static pieces by material to keep both views inexpensive on small GPUs.
  function batchEnvironment() {
    environment.updateMatrixWorld(true);
    const buckets = new Map<string, {
      material: Material;
      cast: boolean;
      receive: boolean;
      parts: Array<MaterialMesh>;
    }>();
    environment.traverse((m) => {
      if (!isSingleMaterialMesh(m) || m === floor) {
        return;
      }
      const key = m.material.uuid + ":" + m.castShadow + ":" + m.receiveShadow;
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.parts.push(m);
      } else {
        buckets.set(key, {
          material: m.material,
          cast: m.castShadow,
          receive: m.receiveShadow,
          parts: [m],
        });
      }
    });
    environment.clear();
    environment.add(floor);
    for (const b of buckets.values()) {
      const g = mergeMeshGeometry(THREE, b.parts, (mesh) => mesh.matrixWorld, [
        "position",
        "normal",
        "uv",
      ]);
      const m = new THREE.Mesh(g, b.material);
      m.castShadow = b.cast;
      m.receiveShadow = b.receive;
      environment.add(m);
    }
  }
  batchEnvironment();

  function createPracticePaint() {
    const guide = canvas(1024, 1024),
      pen = require2DContext(guide);
    pen.setTransform(1024 / W, 0, 0, 1024 / L, 512, 512);
    const { entry, slide, exit } = practiceCourse;
    pen.fillStyle = "#e4ae4b2d";
    pen.fillRect(
      slide.minX,
      slide.minZ,
      slide.maxX - slide.minX,
      slide.maxZ - slide.minZ,
    );
    pen.strokeStyle = "#f9c466";
    pen.lineWidth = 0.15;
    pen.setLineDash([0.42, 0.32]);
    pen.strokeRect(
      slide.minX,
      slide.minZ,
      slide.maxX - slide.minX,
      slide.maxZ - slide.minZ,
    );
    pen.setLineDash([]);
    for (const [gate, text, color] of [
      [entry, "TURN IN", "#ffe1a4"],
      [exit, "GRIP EXIT", "#d7f796"],
    ] as const) {
      pen.fillStyle = color;
      pen.fillRect(gate.minX, gate.z - 0.09, gate.maxX - gate.minX, 0.18);
      pen.save();
      pen.translate((gate.minX + gate.maxX) / 2, gate.z + 1.18);
      pen.rotate(Math.PI);
      pen.font = "bold 0.91px Arial";
      pen.textAlign = "center";
      pen.fillText(text, 0, 0);
      pen.restore();
    }
    const material = new THREE.MeshBasicMaterial({
      map: texture(guide),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const paint = new THREE.Mesh(new THREE.PlaneGeometry(W, L), material);
    paint.rotation.x = -Math.PI / 2;
    paint.position.y = 0.021;
    paint.visible = false;
    scene.add(paint);
    return paint;
  }
  const practicePaint = createPracticePaint();

  const car = createRX7(THREE);
  scene.add(car.group);
  // A soft contact shadow anchors the car independently of the moving shadow map.
  const shadowC = canvas(128, 256),
    sg = require2DContext(shadowC);
  sg.translate(64, 128);
  sg.scale(64, 128);
  const sgGrad = sg.createRadialGradient(0, 0, 0.05, 0, 0, 1);
  sgGrad.addColorStop(0, "rgba(0,0,0,.50)");
  sgGrad.addColorStop(0.55, "rgba(0,0,0,.28)");
  sgGrad.addColorStop(1, "rgba(0,0,0,0)");
  sg.fillStyle = sgGrad;
  sg.fillRect(-1, -1, 2, 2);
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 6.2),
    new THREE.MeshBasicMaterial({
      map: texture(shadowC),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }),
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = 0.016;
  scene.add(contact);
  // Headlamp pools are smooth and steady; they carry forward as the car turns.
  const poolC = canvas(128, 256),
    pg = require2DContext(poolC);
  pg.translate(64, 128);
  pg.scale(64, 128);
  const pgr = pg.createRadialGradient(0, 0, 0.02, 0, 0, 1);
  pgr.addColorStop(0, "rgba(232,247,215,.16)");
  pgr.addColorStop(0.45, "rgba(224,244,218,.07)");
  pgr.addColorStop(1, "rgba(220,240,214,0)");
  pg.fillStyle = pgr;
  pg.fillRect(-1, -1, 2, 2);
  const headPool = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 11),
    new THREE.MeshBasicMaterial({
      map: texture(poolC),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  headPool.rotation.x = -Math.PI / 2;
  headPool.position.y = 0.019;
  scene.add(headPool);

  const reflection = createRenderPass(THREE, renderer, scene, camera, W, L);
  reflection.hideInReflection(floor, practicePaint, contact, headPool);
  function createDrivingEffects() {
    const effects = createTireEffects(THREE, scene, seed);
    reflection.hideInReflection(...effects.objects);
    return effects;
  }
  return {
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
  };
}
