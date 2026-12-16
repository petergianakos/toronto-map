// Material for everything flat in a chunk (parks, water, rails, roads, lane markings).
// Drawn in painter's order without writing depth, so layers never z-fight.
import * as THREE from 'three';

export const flatMaterial = new THREE.MeshLambertMaterial({
  vertexColors: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  flatShading: true, // flat layers have no normals; derive 'up' in the shader
});
