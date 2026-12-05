import type { Matrix4, Mesh, Object3D } from "three";
import type { ThreeRuntime } from "./three.ts";

const attributeSize = { position: 3, normal: 3, uv: 2 };
export const localMatrix = (mesh: Object3D) => {
  mesh.updateMatrix();
  return mesh.matrix;
};

export function mergeMeshGeometry(
  THREE: ThreeRuntime,
  meshes: ReadonlyArray<Mesh>,
  matrixOf: (mesh: Mesh) => Matrix4,
  attributeNames: ReadonlyArray<keyof typeof attributeSize>,
) {
  const geometries = meshes.map((mesh) => {
    const original = mesh.geometry;
    const geometry = original.index
      ? original.toNonIndexed()
      : original.clone();
    geometry.applyMatrix4(matrixOf(mesh));
    if (!geometry.hasAttribute("normal")) {
      geometry.computeVertexNormals();
    }
    return geometry;
  });
  const count = geometries.reduce(
    (total, geometry) => total + geometry.getAttribute("position").count,
    0,
  );
  const merged = new THREE.BufferGeometry();
  for (const name of attributeNames) {
    const size = attributeSize[name];
    const values = new Float32Array(count * size);
    let offset = 0;
    for (const geometry of geometries) {
      const attribute = geometry.getAttribute(name);
      if (attribute) {
        values.set(attribute.array, offset);
      }
      offset += geometry.getAttribute("position").count * size;
    }
    merged.setAttribute(name, new THREE.BufferAttribute(values, size));
  }
  for (const geometry of geometries) {
    geometry.dispose();
  }
  merged.computeBoundingSphere();
  return merged;
}
