// A live reflection probe at the player's car: a small cube map of the real surroundings (buildings,
// street, sky) re-rendered a few times a second, so the paint and glass reflect the actual city.
import * as THREE from 'three';

export class ReflectionProbe {
  readonly target = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
  private cam = new THREE.CubeCamera(0.5, 900, this.target);
  private timer = 0;

  /** Point the given object's PBR materials at this probe. */
  attach(root: THREE.Object3D, on = true) {
    root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && m.isMeshStandardMaterial) { m.envMap = on ? this.target.texture : null; m.needsUpdate = true; }
    });
  }

  update(dt: number, renderer: THREE.WebGLRenderer, scene: THREE.Scene, at: THREE.Vector3, hide: THREE.Object3D, dome: THREE.Object3D) {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.25;
    const domeAt = dome.position.clone();
    hide.visible = false;
    dome.position.copy(at);
    const autoShadow = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    this.cam.position.copy(at);
    this.cam.update(renderer, scene);
    renderer.shadowMap.autoUpdate = autoShadow;
    dome.position.copy(domeAt);
    hide.visible = true;
  }
}
