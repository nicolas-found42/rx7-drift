import type { BufferGeometry, Material, Mesh, Object3D, Texture } from "three";

// The standalone HTML loads the pinned Three.js script before the game bundle.
export type ThreeRuntime = typeof globalThis.THREE;

type MappableMaterial = Material & { map?: Texture | null };
export type MaterialMesh = Mesh<BufferGeometry, MappableMaterial>;

// Three.js marks its meshes with isMesh, including those created by the pinned global runtime.
export function isSingleMaterialMesh(object: Object3D): object is MaterialMesh {
  return "isMesh" in object && object.isMesh === true &&
    "material" in object && !Array.isArray(object.material);
}
