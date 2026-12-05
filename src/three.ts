import type { BufferGeometry, Material, Mesh, Object3D, Texture } from "three";

// The standalone HTML loads the pinned Three.js script before the game bundle.
export type ThreeRuntime = typeof globalThis.THREE;

export type MaterialMesh = Mesh<BufferGeometry, Material>;
type MappableMaterial = Material & { map?: Texture | null };
type MappableMesh = Mesh<BufferGeometry, MappableMaterial | Array<Material>>;

// Three.js exposes isMesh on meshes, but omits it on other scene objects.
export type SceneObject = Object3D & (MappableMesh | { readonly isMesh?: false });
