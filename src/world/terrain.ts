// The base ground. One big plane that follows the player.
import * as THREE from 'three';
import { GROUND_COLOR } from './palette';

export function createGround() {
  const geo = new THREE.PlaneGeometry(8000, 8000);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshLambertMaterial({
    color: new THREE.Color().setRGB(GROUND_COLOR[0] / 255, GROUND_COLOR[1] / 255, GROUND_COLOR[2] / 255, THREE.SRGBColorSpace),
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 0;
  mesh.name = 'ground';
  return {
    mesh,
    follow(x: number, z: number) {
      mesh.position.set(Math.round(x / 100) * 100, -0.01, Math.round(z / 100) * 100);
    },
  };
}
