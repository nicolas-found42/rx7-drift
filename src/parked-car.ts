import type { BufferGeometry, Material, Vector3Tuple } from "three";
import type { MaterialMesh, ThreeRuntime } from "./three.ts";
import { isSingleMaterialMesh } from "./three.ts";
import { localMatrix, mergeMeshGeometry } from "./mesh-merge.ts";

/* A compact procedural Japanese sedan, with batched static geometry. */
export function createParkedCar(THREE: ThreeRuntime, color = 0x25_36_3e) {
  const group = new THREE.Group();
  group.name = "Parked Japanese sedan";
  const paint = new THREE.MeshStandardMaterial({
    color,
    metalness: 0.55,
    roughness: 0.39,
  });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x10_1c_24,
    metalness: 0.48,
    roughness: 0.22,
    side: THREE.DoubleSide,
  });
  const rubber = new THREE.MeshStandardMaterial({
    color: 0x11_15_18,
    roughness: 0.94,
  });
  const trim = new THREE.MeshStandardMaterial({
    color: 0x12_17_1a,
    metalness: 0.22,
    roughness: 0.55,
  });
  const metal = new THREE.MeshStandardMaterial({
    color: 0x76_83_8c,
    metalness: 0.84,
    roughness: 0.32,
  });
  const frontLamp = new THREE.MeshStandardMaterial({
    color: 0xb4_c2_be,
    metalness: 0.32,
    roughness: 0.26,
  });
  const rearLamp = new THREE.MeshStandardMaterial({
    color: 0x74_1b_25,
    metalness: 0.18,
    roughness: 0.3,
  });
  const plate = new THREE.MeshStandardMaterial({
    color: 0xba_c4_ba,
    roughness: 0.7,
  });
  function add(geometry: BufferGeometry, material: Material) {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    return m;
  }
  function box(w: number, h: number, d: number, x: number, y: number, z: number, mat: Material) {
    const m = add(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    return m;
  }
  function poly(points: Array<Vector3Tuple>, mat: Material) {
    const p = points.flat(),
      i = [];
    for (let n = 1; n < points.length - 1; n++) {
      i.push(0, n, n + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(i);
    g.computeVertexNormals();
    return add(g, mat);
  }
  function line(a: Vector3Tuple, b: Vector3Tuple, r: number, mat: Material) {
    const va = new THREE.Vector3(...a),
      vb = new THREE.Vector3(...b),
      v = vb.clone().sub(va);
    const m = add(new THREE.CylinderGeometry(r, r, v.length(), 6), mat);
    m.position.copy(va.add(vb).multiplyScalar(0.5));
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize());
    return m;
  }
  const section = [
    [-2.2, 0.7, 0.56],
    [-2.08, 0.82, 0.75],
    [-1.7, 0.887, 0.815],
    [-1.3, 0.91, 0.818],
    [-0.5, 0.886, 0.812],
    [0.6, 0.887, 0.802],
    [1.3, 0.91, 0.783],
    [1.85, 0.854, 0.705],
    [2.2, 0.69, 0.535],
  ];
  function sample(z: number, col: 1 | 2) {
    for (let i = 1; i < section.length; i++) {
      if (z <= section[i][0]) {
        const t = (z - section[i - 1][0]) / (section[i][0] - section[i - 1][0]);
        return THREE.MathUtils.lerp(
          section[i - 1][col],
          section[i][col],
          Math.max(0, t),
        );
      }
    }
    const last = section.at(-1);
    if (!last) {
      throw new Error("Expected at least one body section.");
    }
    return last[col];
  }
  const p = [],
    idx = [],
    nz = 70,
    nx = 12;
  for (let j = 0; j <= nz; j++) {
    const z = -2.2 + (4.4 * j) / nz,
      w = sample(z, 1),
      h = sample(z, 2);
    for (let i = 0; i <= nx; i++) {
      const u = -1 + (2 * i) / nx;
      p.push(w * u, h - 0.055 * Math.pow(Math.abs(u), 4), z);
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i,
        b = a + nx + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  add(g, paint);
  for (const s of [-1, 1]) {
    const p = [],
      idx = [];
    for (let j = 0; j <= nz; j++) {
      const z = -2.2 + (4.4 * j) / nz;
      let low = 0.285;
      for (const axle of [-1.3, 1.3]) {
        const dz = z - axle;
        if (Math.abs(dz) < 0.363) {
          low = Math.max(low, 0.323 + Math.sqrt(0.363 * 0.363 - dz * dz));
        }
      }
      const high = sample(z, 2) - 0.055;
      low = Math.min(low, high - 0.014);
      p.push(s * sample(z, 1), high, z, s * (sample(z, 1) - 0.012), low, z);
    }
    for (let j = 0; j < nz; j++) {
      const a = j * 2;
      if (s > 0) {
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      } else {
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const side = new THREE.BufferGeometry();
    side.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    side.setIndex(idx);
    side.computeVertexNormals();
    add(side, paint);
    box(0.045, 0.078, 1.85, s * 0.881, 0.29, 0, paint);
  }
  box(1.46, 0.29, 0.14, 0, 0.43, 2.106, paint);
  box(1.49, 0.34, 0.14, 0, 0.455, -2.106, paint);
  box(1.53, 0.043, 0.15, 0, 0.292, 2.105, trim);
  box(1.55, 0.043, 0.14, 0, 0.288, -2.1, trim);
  box(0.65, 0.115, 0.018, 0, 0.537, 2.185, trim);
  box(0.44, 0.13, 0.018, 0, 0.414, 2.185, plate);
  box(0.43, 0.155, 0.018, 0, 0.455, -2.185, plate);
  for (const s of [-1, 1]) {
    box(0.36, 0.109, 0.026, s * 0.55, 0.591, 2.18, frontLamp);
    box(0.395, 0.125, 0.026, s * 0.565, 0.637, -2.18, rearLamp);
    box(0.4, 0.008, 0.018, s * 0.55, 0.695, -2.19, metal);
  }
  // Roof, front windshield, and rear windshield each slope into the beltline.
  function curvedPane(
    z0: number, z1: number, y0: number, y1: number, w0: number, w1: number, mat: Material,
  ) {
    const p = [],
      idx = [],
      nx = 10,
      nz = 4;
    for (let j = 0; j <= nz; j++) {
      const t = j / nz;
      for (let i = 0; i <= nx; i++) {
        const u = -1 + (2 * i) / nx;
        p.push(
          THREE.MathUtils.lerp(w0, w1, t) * u,
          THREE.MathUtils.lerp(y0, y1, t) - 0.065 * u * u,
          THREE.MathUtils.lerp(z0, z1, t),
        );
      }
    }
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i,
          b = a + nx + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    add(g, mat);
  }
  curvedPane(-0.65, 0.32, 1.415, 1.42, 0.635, 0.635, paint);
  curvedPane(0.32, 1.055, 1.418, 0.845, 0.635, 0.784, glass);
  curvedPane(-1.39, -0.65, 0.857, 1.415, 0.775, 0.635, glass);
  for (const s of [-1, 1]) {
    const a: Vector3Tuple = [s * 0.784, 0.78, 1.055],
      b: Vector3Tuple = [s * 0.635, 1.355, 0.32],
      c: Vector3Tuple = [s * 0.635, 1.35, -0.65],
      d: Vector3Tuple = [s * 0.775, 0.792, -1.39];
    poly([a, b, [s * 0.635, 1.353, -0.13], [s * 0.809, 0.793, -0.12]], glass);
    poly([[s * 0.809, 0.793, -0.17], [s * 0.635, 1.353, -0.19], c, d], glass);
    line(a, b, 0.026, paint);
    line(b, c, 0.028, paint);
    line(c, d, 0.045, paint);
    line([s * 0.809, 0.793, -0.145], [s * 0.635, 1.353, -0.16], 0.027, trim);
    line(a, d, 0.012, metal);
    box(0.026, 0.02, 0.14, s * 0.893, 0.758, -0.44, metal);
    box(0.026, 0.02, 0.14, s * 0.889, 0.752, 0.24, metal);
    line([s * 0.888, 0.739, -0.14], [s * 0.888, 0.34, -0.14], 0.0035, trim);
    const mirror = add(new THREE.SphereGeometry(1, 12, 6), paint);
    mirror.position.set(s * 0.985, 0.91, 0.75);
    mirror.scale.set(0.105, 0.06, 0.105);
    box(0.15, 0.014, 0.095, s * 0.9, 0.875, 0.75, trim);
  }
  box(1.42, 0.12, 3.55, 0, 0.294, 0, trim);
  for (const z of [-1.3, 1.3]) {
    for (const s of [-1, 1]) {
      const tire = add(
        new THREE.CylinderGeometry(0.323, 0.323, 0.21, 20),
        rubber,
      );
      tire.rotation.z = Math.PI / 2;
      tire.position.set(s * 0.851, 0.323, z);
      const hub = add(
        new THREE.CylinderGeometry(0.225, 0.225, 0.012, 20),
        trim,
      );
      hub.rotation.z = Math.PI / 2;
      hub.position.set(s * 0.964, 0.323, z);
      const rim = add(new THREE.TorusGeometry(0.212, 0.012, 4, 20), metal);
      rim.rotation.y = Math.PI / 2;
      rim.position.set(s * 0.972, 0.323, z);
      const center = add(
        new THREE.CylinderGeometry(0.05, 0.05, 0.018, 12),
        metal,
      );
      center.rotation.z = Math.PI / 2;
      center.position.set(s * 0.977, 0.323, z);
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        const spoke = box(
          0.018,
          0.043,
          0.166,
          s * 0.976,
          0.323 + Math.sin(a) * 0.115,
          z + Math.cos(a) * 0.115,
          metal,
        );
        spoke.rotation.x = -a;
      }
    }
  }
  // One mesh per material, so the distant cars cost eight draw calls apiece.
  const sets = new Map<string, Array<MaterialMesh>>();
  // Every child was added by add(), which creates a single-material mesh.
  for (const child of group.children) {
    if (!isSingleMaterialMesh(child)) {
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
    for (const part of parts) {
      group.remove(part);
      part.geometry.dispose();
    }
    add(geo, parts[0].material);
  }
  return group;
}
