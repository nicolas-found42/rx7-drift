import type { Object3D, PerspectiveCamera, Scene, WebGLRenderer } from "three";
import type { ThreeRuntime } from "./three.ts";

const MAIN_VIEW = 1;

export function createRenderPass(
  THREE: ThreeRuntime,
  renderer: WebGLRenderer,
  scene: Scene,
  camera: PerspectiveCamera,
  W: number,
  L: number,
) {
  // Subtle true planar reflection, composited over the textured concrete.
  const reflectionTarget = new THREE.WebGLRenderTarget(640, 400, {
    type:
      renderer.capabilities.isWebGL2 &&
      renderer.extensions.has("EXT_color_buffer_float")
        ? THREE.HalfFloatType
        : THREE.UnsignedByteType,
    depthBuffer: true,
  });
  const mirrorCam = new THREE.PerspectiveCamera(),
    textureMatrix = new THREE.Matrix4(),
    biasMatrix = new THREE.Matrix4().set(
      0.5,
      0,
      0,
      0.5,
      0,
      0.5,
      0,
      0.5,
      0,
      0,
      0.5,
      0.5,
      0,
      0,
      0,
      1,
    );
  const resolution = new THREE.Vector2(640, 400);
  const mirrorMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      tReflection: { value: reflectionTarget.texture },
      tMatrix: { value: textureMatrix },
      eye: { value: camera.position },
      resolution: { value: resolution },
    },
    vertexShader: `uniform mat4 tMatrix; varying vec4 vProj; varying vec3 vWorld; void main(){ vec4 w=modelMatrix*vec4(position,1.); vWorld=w.xyz; vProj=tMatrix*w; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform sampler2D tReflection; uniform vec3 eye; uniform vec2 resolution; varying vec4 vProj; varying vec3 vWorld; void main(){ vec2 uv=vProj.xy/vProj.w; vec2 d=1.6/resolution; vec3 col=texture2D(tReflection,uv).rgb*.32; col+=texture2D(tReflection,uv+d).rgb*.17; col+=texture2D(tReflection,uv-d).rgb*.17; col+=texture2D(tReflection,uv+vec2(-d.x,d.y)).rgb*.17; col+=texture2D(tReflection,uv+vec2(d.x,-d.y)).rgb*.17; float f=pow(1.-clamp(normalize(eye-vWorld).y,0.,1.),3.); gl_FragColor=vec4(col,.055+f*.16);\n#include <tonemapping_fragment>\n#include <colorspace_fragment> }`,
  });
  const mirror = new THREE.Mesh(new THREE.PlaneGeometry(W, L), mirrorMat);
  mirror.rotation.x = -Math.PI / 2;
  mirror.position.y = 0.008;
  scene.add(mirror);
  const clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.03);

  const look = new THREE.Vector3();
  camera.layers.enable(MAIN_VIEW);
  mirror.layers.set(MAIN_VIEW);

  function hideInReflection(...meshes: Array<Object3D>) {
    for (const mesh of meshes) {
      mesh.layers.set(MAIN_VIEW);
    }
  }
  function render(casterMoved: boolean) {
    renderer.shadowMap.needsUpdate ||= casterMoved;
    camera.updateMatrixWorld();
    mirrorCam.position.copy(camera.position);
    mirrorCam.position.y = -camera.position.y;
    camera.getWorldDirection(look);
    look.add(camera.position);
    look.y = -look.y;
    mirrorCam.up.set(0, -1, 0);
    mirrorCam.lookAt(look);
    mirrorCam.projectionMatrix.copy(camera.projectionMatrix);
    mirrorCam.updateMatrixWorld();
    mirrorCam.matrixWorldInverse.copy(mirrorCam.matrixWorld).invert();
    textureMatrix
      .copy(biasMatrix)
      .multiply(mirrorCam.projectionMatrix)
      .multiply(mirrorCam.matrixWorldInverse);

    const previousPlanes = renderer.clippingPlanes;
    const previousTarget = renderer.getRenderTarget();
    renderer.clippingPlanes = [clipPlane];
    renderer.setRenderTarget(reflectionTarget);
    try {
      renderer.render(scene, mirrorCam);
    } finally {
      renderer.setRenderTarget(previousTarget);
      renderer.clippingPlanes = previousPlanes;
    }
    renderer.render(scene, camera);
  }

  function resize(width: number, height: number) {
    const rw = Math.min(768, Math.max(240, Math.floor(width * 0.48)));
    const rh = Math.min(480, Math.max(200, Math.floor(height * 0.48)));
    reflectionTarget.setSize(rw, rh);
    resolution.set(rw, rh);
    renderer.shadowMap.needsUpdate = true;
  }

  return { hideInReflection, render, resize };
}
