import type {
  BufferGeometry,
  Group,
  Material,
  Mesh,
  MeshPhysicalMaterial,
  Object3D,
  Vector2Tuple,
  Vector3Tuple,
} from "three";
import type { MaterialMesh, ThreeRuntime } from "./three.ts";
import { require2DContext } from "./canvas.ts";
import { isSingleMaterialMesh } from "./three.ts";
import { localMatrix, mergeMeshGeometry } from "./mesh-merge.ts";

/* Procedural FD3S RX-7. All geometry and decals are generated locally. */
export function createRX7(THREE: ThreeRuntime) {
  "use strict";
  const group = new THREE.Group();
  group.name = "Mazda RX-7 FD3S";
  const body = new THREE.Group();
  body.position.y = 0.56;
  group.add(body);
  const shell = new THREE.Group();
  shell.position.y = -0.56;
  body.add(shell);
  const wheels: Array<Group> = [],
    frontWheels: Array<Group> = [],
    tailLights: Array<Mesh<BufferGeometry, MeshPhysicalMaterial>> = [],
    headLights: Array<MaterialMesh> = [];
  const paint = new THREE.MeshPhysicalMaterial({
    color: 0xa6_0e_25,
    metalness: 0.64,
    roughness: 0.27,
    clearcoat: 1,
    clearcoatRoughness: 0.13,
  });
  const redDark = new THREE.MeshPhysicalMaterial({
    color: 0x7b_0b_19,
    metalness: 0.57,
    roughness: 0.33,
    clearcoat: 1,
  });
  const rubber = new THREE.MeshStandardMaterial({
    color: 0x11_13_16,
    roughness: 0.92,
    metalness: 0.02,
  });
  const rubberDetail = new THREE.MeshStandardMaterial({
    color: 0x1d_20_24,
    roughness: 0.85,
  });
  const trim = new THREE.MeshStandardMaterial({
    color: 0x0b_0e_13,
    roughness: 0.49,
    metalness: 0.25,
  });
  const shadow = new THREE.MeshBasicMaterial({ color: 0x05_07_0a });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x17_23_30,
    roughness: 0.16,
    metalness: 0.37,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    side: THREE.DoubleSide,
  });
  const polished = new THREE.MeshStandardMaterial({
    color: 0xae_b4_bf,
    metalness: 0.95,
    roughness: 0.2,
  });
  const gunmetal = new THREE.MeshStandardMaterial({
    color: 0x49_51_5b,
    metalness: 0.94,
    roughness: 0.29,
  });
  const brakeMat = new THREE.MeshStandardMaterial({
    color: 0x74_79_81,
    metalness: 0.83,
    roughness: 0.56,
  });
  const lensRed = new THREE.MeshPhysicalMaterial({
    color: 0x80_0d_17,
    emissive: 0xff_17_2b,
    emissiveIntensity: 0.48,
    metalness: 0.22,
    roughness: 0.22,
    clearcoat: 1,
  });
  const lensWhite = new THREE.MeshStandardMaterial({
    color: 0xff_f3_d9,
    emissive: 0xff_ec_c7,
    emissiveIntensity: 2.2,
    roughness: 0.23,
    metalness: 0.12,
  });
  const amber = new THREE.MeshStandardMaterial({
    color: 0xf8_a1_3d,
    emissive: 0xf7_8b_23,
    emissiveIntensity: 0.28,
    roughness: 0.35,
  });
  function mesh<M extends Material>(geometry: BufferGeometry, material: M, parent = shell) {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  function box<M extends Material>(
    w: number, h: number, d: number, x: number, y: number, z: number,
    material: M, parent?: Group,
  ): Mesh<BufferGeometry, M>;
  function box(
    w: number, h: number, d: number, x: number, y: number, z: number,
    material: Material = paint, parent = shell,
  ) {
    const m = mesh(new THREE.BoxGeometry(w, h, d), material, parent);
    m.position.set(x, y, z);
    return m;
  }
  function ellipsoid(
    x: number, y: number, z: number, sx: number, sy: number, sz: number,
    material: Material = paint, parent = shell,
  ) {
    const m = mesh(new THREE.SphereGeometry(1, 24, 12), material, parent);
    m.scale.set(sx, sy, sz);
    m.position.set(x, y, z);
    return m;
  }
  function roundedBox(
    w: number, h: number, d: number, r: number, x: number, y: number, z: number,
    material: Material = paint, parent = shell,
  ) {
    r = Math.min(r, w / 2 - 0.001, h / 2 - 0.001);
    const shape = new THREE.Shape(),
      a = -w / 2,
      b = -h / 2;
    shape.moveTo(a + r, b);
    shape.lineTo(a + w - r, b);
    shape.quadraticCurveTo(a + w, b, a + w, b + r);
    shape.lineTo(a + w, b + h - r);
    shape.quadraticCurveTo(a + w, b + h, a + w - r, b + h);
    shape.lineTo(a + r, b + h);
    shape.quadraticCurveTo(a, b + h, a, b + h - r);
    shape.lineTo(a, b + r);
    shape.quadraticCurveTo(a, b, a + r, b);
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: d,
      bevelEnabled: false,
      curveSegments: 5,
    });
    g.translate(0, 0, -d / 2);
    const m = mesh(g, material, parent);
    m.position.set(x, y, z);
    return m;
  }
  function poly(points: Array<Vector3Tuple>, material: Material, parent = shell) {
    const p = [];
    for (const point of points) {
      p.push(...point);
    }
    const indices = [];
    for (let i = 1; i < points.length - 1; i++) {
      indices.push(0, i, i + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return mesh(geo, material, parent);
  }
  function tube(points: Array<Vector3Tuple>, r: number, material: Material = trim, parent = shell) {
    const curve = new THREE.CatmullRomCurve3(
      points.map((p) => new THREE.Vector3(...p)),
    );
    return mesh(
      new THREE.TubeGeometry(
        curve,
        Math.max(8, points.length * 5),
        r,
        6,
        false,
      ),
      material,
      parent,
    );
  }
  function bar(a: Vector3Tuple, b: Vector3Tuple, r: number, material: Material = paint, parent = shell) {
    const va = new THREE.Vector3(...a),
      vb = new THREE.Vector3(...b),
      d = vb.clone().sub(va);
    const m = mesh(
      new THREE.CylinderGeometry(r, r, d.length(), 8),
      material,
      parent,
    );
    m.position.copy(va.add(vb).multiplyScalar(0.5));
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return m;
  }
  const widthSections: Array<Vector2Tuple> = [
    [-2.17, 0.74],
    [-2.07, 0.835],
    [-1.82, 0.885],
    [-1.225, 0.925],
    [-0.5, 0.885],
    [0.38, 0.88],
    [1.2, 0.92],
    [1.8, 0.872],
    [2.04, 0.785],
    [2.15, 0.66],
  ];
  const heightSections: Array<Vector2Tuple> = [
    [-2.17, 0.64],
    [-2.02, 0.755],
    [-1.55, 0.775],
    [-0.7, 0.775],
    [0.3, 0.755],
    [0.9, 0.728],
    [1.5, 0.692],
    [1.88, 0.65],
    [2.15, 0.455],
  ];
  function interp(a: Array<Vector2Tuple>, z: number) {
    for (let i = 1; i < a.length; i++) {
      if (z <= a[i][0]) {
        const t = (z - a[i - 1][0]) / (a[i][0] - a[i - 1][0]);
        return THREE.MathUtils.lerp(a[i - 1][1], a[i][1], Math.max(0, t));
      }
    }
    const last = a.at(-1);
    if (!last) {
      throw new Error("Expected at least one body section.");
    }
    return last[1];
  }
  function width(z: number) {
    return interp(widthSections, z);
  }
  function crown(z: number, u: number) {
    const f =
      Math.exp(-Math.pow((z - 1.2) / 0.48, 2)) +
      Math.exp(-Math.pow((z + 1.225) / 0.48, 2));
    return (
      interp(heightSections, z) +
      0.11 * f * Math.exp(-Math.pow((Math.abs(u) - 0.81) / 0.22, 2)) -
      0.054 * Math.pow(Math.abs(u), 5)
    );
  }
  const zs = [];
  for (let j = 0; j <= 112; j++) {
    zs.push(-2.17 + (4.32 * j) / 112);
  }
  // Body top and shoulders have smooth, compound curvature rather than box faces.
  const verts = [],
    idx = [],
    nAcross = 20;
  for (let j = 0; j < zs.length; j++) {
    const z = zs[j];
    for (let i = 0; i <= nAcross; i++) {
      const u = -1 + (2 * i) / nAcross;
      verts.push(width(z) * u, crown(z, u), z);
    }
  }
  for (let j = 0; j < zs.length - 1; j++) {
    for (let i = 0; i < nAcross; i++) {
      const a = j * (nAcross + 1) + i,
        b = a + nAcross + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  topGeo.setIndex(idx);
  topGeo.computeVertexNormals();
  mesh(topGeo, paint);
  // Cut the side skin around the wheel openings; the tires do not intersect a solid slab.
  for (const s of [-1, 1]) {
    const p = [],
      ix = [];
    for (let j = 0; j < zs.length; j++) {
      const z = zs[j],
        w = width(z);
      let bottom = 0.275;
      for (const axle of [-1.225, 1.2]) {
        const dz = z - axle;
        if (Math.abs(dz) < 0.382) {
          bottom = Math.max(bottom, 0.325 + Math.sqrt(0.382 * 0.382 - dz * dz));
        }
      }
      const top = crown(z, s);
      bottom = Math.min(bottom, top - 0.016);
      p.push(s * w, top, z, s * (w - 0.012), bottom, z);
    }
    for (let j = 0; j < zs.length - 1; j++) {
      const a = j * 2;
      if (s > 0) {
        ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      } else {
        ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(ix);
    g.computeVertexNormals();
    mesh(g, paint);
    for (const axle of [-1.225, 1.2]) {
      const points: Array<Vector3Tuple> = [];
      for (let i = 0; i <= 24; i++) {
        const a = (Math.PI * i) / 24,
          z = axle + 0.382 * Math.cos(a);
        points.push([s * (width(z) + 0.003), 0.325 + 0.382 * Math.sin(a), z]);
      }
      tube(points, 0.011, paint);
    }
    // Low side skirt and a subtle black bottom edge between the wheel arches.
    roundedBox(0.055, 0.095, 1.64, 0.025, s * 0.885, 0.29, -0.012, redDark);
    box(0.058, 0.028, 1.65, s * 0.89, 0.248, -0.012, trim);
  }
  // Round front and rear closures, air intakes and a deep lower valance.
  roundedBox(1.52, 0.24, 0.13, 0.08, 0, 0.388, 2.042, paint);
  roundedBox(1.57, 0.31, 0.12, 0.09, 0, 0.424, -2.101, paint);
  roundedBox(1.12, 0.135, 0.025, 0.045, 0, 0.335, 2.115, shadow);
  for (let i = -3; i <= 3; i++) {
    box(0.008, 0.12, 0.026, i * 0.14, 0.335, 2.132, trim);
  }
  box(1.46, 0.026, 0.17, 0, 0.251, 2.065, trim);
  for (const s of [-1, 1]) {
    roundedBox(0.205, 0.063, 0.025, 0.02, s * 0.659, 0.433, 2.116, amber);
    roundedBox(0.23, 0.095, 0.023, 0.024, s * 0.638, 0.315, 2.114, shadow);
    box(0.19, 0.008, 0.025, s * 0.638, 0.315, 2.134, gunmetal);
  }
  box(1.38, 0.055, 0.17, 0, 0.25, -2.095, trim);
  // The canopy is individually shaped: painted roof, steep front glass and large rear hatch.
  function canopySurface(
    z0: number, z1: number, y0: number, y1: number, w0: number, w1: number, material: Material,
  ) {
    const p = [],
      ix = [],
      nz = 10,
      nx = 24;
    for (let j = 0; j <= nz; j++) {
      const t = j / nz,
        z = THREE.MathUtils.lerp(z0, z1, t),
        w = THREE.MathUtils.lerp(w0, w1, t),
        y = THREE.MathUtils.lerp(y0, y1, t);
      for (let i = 0; i <= nx; i++) {
        const u = -1 + (2 * i) / nx;
        p.push(
          w * u,
          y - 0.075 * u * u + 0.017 * Math.sin(t * Math.PI),
          z + 0.025 * (1 - u * u) * Math.sin(t * Math.PI),
        );
      }
    }
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i,
          b = a + nx + 1;
        ix.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(ix);
    g.computeVertexNormals();
    return mesh(g, material);
  }
  canopySurface(-0.61, 0.23, 1.227, 1.224, 0.609, 0.605, paint);
  canopySurface(0.23, 0.94, 1.223, 0.812, 0.605, 0.757, glass);
  canopySurface(-1.45, -0.61, 0.815, 1.225, 0.74, 0.609, glass);
  for (const s of [-1, 1]) {
    const a: Vector3Tuple = [s * 0.757, 0.784, 0.91],
      b: Vector3Tuple = [s * 0.605, 1.149, 0.23],
      c: Vector3Tuple = [s * 0.609, 1.152, -0.61],
      d: Vector3Tuple = [s * 0.74, 0.784, -1.45];
    poly([a, b, [s * 0.61, 1.15, -0.26], [s * 0.79, 0.774, -0.28]], glass);
    poly(
      [
        [s * 0.79, 0.774, -0.32],
        [s * 0.61, 1.15, -0.31],
        c,
        [s * 0.75, 0.784, -1.34],
      ],
      glass,
    );
    bar(a, b, 0.025, paint);
    tube([b, [s * 0.616, 1.158, -0.15], c], 0.028, paint);
    bar(c, d, 0.047, paint);
    bar([s * 0.79, 0.775, -0.3], [s * 0.61, 1.152, -0.285], 0.016, trim);
    tube(
      [a, [s * 0.82, 0.774, 0.4], [s * 0.833, 0.776, -0.28], d],
      0.014,
      trim,
    );
    // Door seam is only a few millimetres wide and follows the sculpted flank.
    tube(
      [
        [s * 0.888, 0.755, 0.68],
        [s * 0.891, 0.54, 0.74],
        [s * 0.891, 0.346, 0.66],
        [s * 0.894, 0.322, -0.66],
        [s * 0.897, 0.54, -0.82],
        [s * 0.891, 0.753, -0.83],
      ],
      0.0042,
      trim,
    );
    roundedBox(0.028, 0.027, 0.14, 0.009, s * 0.897, 0.727, -0.653, trim);
    box(0.029, 0.009, 0.105, s * 0.912, 0.739, -0.657, polished);
    bar([s * 0.77, 0.79, 0.56], [s * 0.965, 0.867, 0.56], 0.024, trim);
    ellipsoid(s * 1.006, 0.88, 0.535, 0.116, 0.065, 0.105, paint);
    ellipsoid(s * 1.007, 0.878, 0.465, 0.093, 0.043, 0.012, glass);
  }
  tube(
    [
      [-0.607, 1.153, 0.23],
      [0, 1.226, 0.23],
      [0.607, 1.153, 0.23],
    ],
    0.014,
    trim,
  );
  tube(
    [
      [-0.756, 0.74, 0.94],
      [0, 0.816, 0.94],
      [0.756, 0.74, 0.94],
    ],
    0.015,
    trim,
  );
  // Two fine windscreen wipers sit on the glass.
  bar([-0.57, 0.783, 0.845], [-0.12, 0.846, 0.76], 0.007, trim);
  bar([0.13, 0.807, 0.88], [0.54, 0.82, 0.79], 0.007, trim);
  // Hood panel seams preserve the long low RX-7 nose.
  for (const s of [-1, 1]) {
    const p: Array<Vector3Tuple> = [];
    for (let i = 0; i <= 10; i++) {
      const z = 0.94 + i * 0.09;
      const x = s * (0.44 + 0.06 * (i / 10));
      p.push([x, crown(z, x / width(z)) + 0.005, z]);
    }
    tube(p, 0.0037, trim);
  }
  tube(
    [
      [-0.5, crown(1.84, -0.56) + 0.004, 1.84],
      [0, crown(1.86, 0) + 0.004, 1.86],
      [0.5, crown(1.84, 0.56) + 0.004, 1.84],
    ],
    0.0035,
    trim,
  );
  // Raised pop-up housings, warm projector faces and black seals.
  for (const s of [-1, 1]) {
    const housing = roundedBox(
      0.385,
      0.184,
      0.28,
      0.035,
      s * 0.563,
      0.807,
      1.573,
      paint,
    );
    housing.rotation.x = -0.08;
    roundedBox(0.347, 0.132, 0.018, 0.022, s * 0.563, 0.806, 1.722, trim);
    const lamp = roundedBox(
      0.297,
      0.091,
      0.021,
      0.018,
      s * 0.563,
      0.809,
      1.735,
      lensWhite,
    );
    headLights.push(lamp);
    for (let i = -2; i <= 2; i++) {
      box(0.002, 0.087, 0.003, s * 0.563 + i * 0.049, 0.809, 1.747, polished);
    }
    roundedBox(0.392, 0.013, 0.294, 0.006, s * 0.563, 0.903, 1.563, paint);
  }
  // FD's smoked rear panel and its four circular lamps.
  roundedBox(1.55, 0.226, 0.035, 0.095, 0, 0.65, -2.15, trim);
  for (const s of [-1, 1]) {
    for (const x of [0.362, 0.622]) {
      const lamp = mesh(
        new THREE.CylinderGeometry(0.087, 0.087, 0.022, 32),
        lensRed,
      );
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(s * x, 0.652, -2.178);
      tailLights.push(lamp);
      const rim = mesh(new THREE.TorusGeometry(0.083, 0.006, 5, 32), redDark);
      rim.position.set(s * x, 0.652, -2.193);
      const ring = mesh(new THREE.TorusGeometry(0.056, 0.003, 4, 32), lensRed);
      ring.position.set(s * x, 0.652, -2.195);
    }
  }
  for (const s of [-1, 1]) {
    roundedBox(
      0.085,
      0.045,
      0.017,
      0.012,
      s * 0.183,
      0.638,
      -2.176,
      new THREE.MeshStandardMaterial({
        color: 0xb8_b1_a7,
        metalness: 0.25,
        roughness: 0.25,
      }),
    );
  }
  // Procedural decals keep the deliverable independent of fonts, images or asset servers.
  function decal(
    w: number, h: number, x: number, y: number, z: number,
    draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
    rear = true,
  ) {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = Math.max(96, Math.round((512 * h) / w));
    const ctx = require2DContext(canvas);
    draw(ctx, canvas.width, canvas.height);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const m = mesh(new THREE.PlaneGeometry(w, h), mat);
    m.position.set(x, y, z);
    if (rear) {
      m.rotation.y = Math.PI;
    }
    m.castShadow = false;
    return m;
  }
  decal(0.43, 0.218, 0, 0.404, -2.171, (c, w, h) => {
    c.fillStyle = "#e8e5d7";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#87918c";
    c.lineWidth = 9;
    c.strokeRect(4, 4, w - 8, h - 8);
    c.textAlign = "center";
    c.fillStyle = "#234636";
    c.font = "500 40px sans-serif";
    c.fillText("品川 330", w / 2, 54);
    c.font = "700 102px sans-serif";
    c.fillText("• ７ ０", w / 2, h - 24);
    c.font = "500 31px sans-serif";
    c.fillText("ほ", 50, h - 43);
  });
  decal(0.285, 0.065, 0.54, 0.477, -2.174, (c, w, h) => {
    c.fillStyle = "#c8cdd4";
    c.font = "italic 700 88px sans-serif";
    c.textAlign = "center";
    c.fillText("RX-7", w / 2, 95);
  });
  decal(0.205, 0.057, 0, 0.679, -2.177, (c, w, h) => {
    c.fillStyle = "#aeb7c6";
    c.font = "700 68px sans-serif";
    c.textAlign = "center";
    c.fillText("mazda", w / 2, 86);
  });
  // A polished exhaust tip with a black bore below the left rear corner.
  const exhaust = mesh(
    new THREE.CylinderGeometry(0.068, 0.068, 0.19, 24),
    polished,
  );
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(-0.605, 0.285, -2.149);
  const exhaustBore = mesh(new THREE.CircleGeometry(0.052, 24), shadow);
  exhaustBore.rotation.y = Math.PI;
  exhaustBore.position.set(-0.605, 0.285, -2.246);
  // Modest factory-style rear wing, with genuine open space under it.
  for (const s of [-1, 1]) {
    const support = box(0.072, 0.19, 0.13, s * 0.55, 0.868, -1.79, paint);
    support.rotation.x = 0.15;
  }
  roundedBox(1.67, 0.055, 0.255, 0.024, 0, 0.975, -1.795, paint);
  for (const s of [-1, 1]) {
    ellipsoid(s * 0.815, 0.977, -1.79, 0.063, 0.029, 0.126, paint);
  }
  // Third brake light beneath the wing.
  const third = box(0.29, 0.018, 0.013, 0, 0.809, -1.988, lensRed);
  tailLights.push(third);
  box(1.3, 0.14, 3.45, 0, 0.304, -0.02, shadow);
  // Wheels: steer pivots are separate from X-axis rotating wheel assemblies.
  for (const z of [1.2, -1.225]) {
    for (const s of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(s * 0.858, 0.325, z);
      group.add(pivot);
      if (z > 0) {
        frontWheels.push(pivot);
      }
      const wheel = new THREE.Group();
      pivot.add(wheel);
      wheels.push(wheel);
      wheel.userData = {
        side: s,
        axle: z > 0 ? "front" : "rear",
        radius: 0.322,
      };
      const tire = mesh(
        new THREE.CylinderGeometry(0.322, 0.322, 0.238, 40, 1, false),
        rubber,
        wheel,
      );
      tire.rotation.z = Math.PI / 2;
      const sidewall = mesh(
        new THREE.CylinderGeometry(0.286, 0.286, 0.246, 40),
        rubberDetail,
        wheel,
      );
      sidewall.rotation.z = Math.PI / 2;
      const barrel = mesh(
        new THREE.CylinderGeometry(0.239, 0.239, 0.252, 32),
        gunmetal,
        wheel,
      );
      barrel.rotation.z = Math.PI / 2;
      const disc = mesh(
        new THREE.CylinderGeometry(0.196, 0.196, 0.013, 32),
        brakeMat,
        wheel,
      );
      disc.rotation.z = Math.PI / 2;
      disc.position.x = s * 0.113;
      for (const side of [-1, 1]) {
        const rim = mesh(
          new THREE.TorusGeometry(0.231, 0.013, 7, 40),
          polished,
          wheel,
        );
        rim.rotation.y = Math.PI / 2;
        rim.position.x = side * 0.128;
      }
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        const spoke = box(
          0.032,
          0.048,
          0.194,
          s * 0.143,
          Math.sin(a) * 0.115,
          Math.cos(a) * 0.115,
          gunmetal,
          wheel,
        );
        spoke.rotation.x = -a;
        const detail = box(
          0.008,
          0.013,
          0.175,
          s * 0.161,
          Math.sin(a) * 0.115,
          Math.cos(a) * 0.115,
          polished,
          wheel,
        );
        detail.rotation.x = -a;
        const nut = mesh(
          new THREE.CylinderGeometry(0.009, 0.009, 0.012, 6),
          polished,
          wheel,
        );
        nut.rotation.z = Math.PI / 2;
        nut.position.set(s * 0.171, Math.sin(a) * 0.039, Math.cos(a) * 0.039);
      }
      const hub = mesh(
        new THREE.CylinderGeometry(0.057, 0.057, 0.029, 24),
        gunmetal,
        wheel,
      );
      hub.rotation.z = Math.PI / 2;
      hub.position.x = s * 0.15;
      const cap = mesh(
        new THREE.CylinderGeometry(0.023, 0.023, 0.032, 20),
        polished,
        wheel,
      );
      cap.rotation.z = Math.PI / 2;
      cap.position.x = s * 0.165;
      for (const x of [-0.075, 0, 0.075]) {
        const tread = mesh(
          new THREE.TorusGeometry(0.321, 0.0025, 4, 40),
          rubberDetail,
          wheel,
        );
        tread.rotation.y = Math.PI / 2;
        tread.position.x = x;
      }
      // Calipers stay stationary while the wheel spins.
      box(0.045, 0.13, 0.07, s * 0.101, 0.13, -0.09, redDark, pivot);
    }
  }
  // Batch rigid pieces by material. This preserves suspension, steering and wheel
  // animation while reducing the tiny trim pieces to a handful of draw calls.
  function batchRigidParts(parent: Group, exclude = new Set<Object3D>()) {
    const sets = new Map<string, Array<MaterialMesh>>();
    for (const child of parent.children) {
      if (
        !isSingleMaterialMesh(child) ||
        exclude.has(child) ||
        child.material.map
      ) {
        continue;
      }
      const key = child.material.uuid;
      const parts = sets.get(key);
      if (parts) {
        parts.push(child);
      } else {
        sets.set(key, [child]);
      }
    }
    for (const parts of sets.values()) {
      if (parts.length < 2) {
        continue;
      }
      const geo = mergeMeshGeometry(THREE, parts, localMatrix, [
        "position",
        "normal",
      ]);
      const combined = new THREE.Mesh(geo, parts[0].material);
      combined.castShadow = true;
      combined.receiveShadow = true;
      combined.name = "Batched RX-7 details";
      parent.add(combined);
      for (const part of parts) {
        parent.remove(part);
        part.geometry.dispose();
      }
    }
  }
  batchRigidParts(shell, new Set([...tailLights, ...headLights]));
  for (const wheel of wheels) {
    batchRigidParts(wheel);
  }
  group.userData = {
    name: "Mazda RX-7 FD3S",
    length: 4.32,
    width: 1.85,
    wheelbase: 2.425,
    bodyPivotHeight: 0.56,
    wheelRadius: 0.322,
  };
  return { group, body, wheels, frontWheels, tailLights, headLights };
}
