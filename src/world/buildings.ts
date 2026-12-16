// Shared building material: vertex colours + procedural windows that glow at night.
import * as THREE from 'three';

export const buildingUniforms = {
  uNight: { value: 0 },
};

export const buildingMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
buildingMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uNight = buildingUniforms.uNight;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNor;')
    .replace(
      '#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNor = normal;',
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
varying vec3 vWPos;
varying vec3 vWNor;
uniform float uNight;
float winMask; float winRnd;
float h21(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
{
  float wall = 1.0 - step(0.5, abs(vWNor.y));
  vec2 t = normalize(vec2(-vWNor.z, vWNor.x) + 1e-5);
  float u = dot(vWPos.xz, t);
  vec2 cell = vec2(u / 3.2, (vWPos.y - 1.0) / 3.4);
  vec2 f = fract(cell);
  winMask = wall * step(0.3, f.x) * step(f.x, 0.7) * step(0.35, f.y) * step(f.y, 0.78) * step(1.0, vWPos.y);
  // fade the pattern out where windows get smaller than a few pixels (stops shimmering)
  vec2 fw = fwidth(cell);
  winMask *= 1.0 - smoothstep(0.12, 0.35, max(fw.x, fw.y));
  winRnd = h21(floor(cell) + floor(vWNor.xz * 7.0) * 13.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.55 + vec3(0.04, 0.07, 0.11), winMask * 0.35);
}`,
    )
    .replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
{
  float on = step(0.55, winRnd) * winMask * uNight;
  vec3 warm = mix(vec3(1.0, 0.72, 0.38), vec3(1.0, 0.9, 0.7), fract(winRnd * 7.3));
  totalEmissiveRadiance += warm * on * (0.35 + 0.45 * fract(winRnd * 3.1));
}`,
    );
};
