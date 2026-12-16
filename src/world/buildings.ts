// Building material: facade atlas (windows, brick, glass…), shingle/gravel roofs,
// sky reflections in glass, and windows that light up at night.
import * as THREE from 'three';
import { createFacadeAtlas, FACADE_BAYS } from './facades';

export const buildingUniforms = {
  uNight: { value: 0 },
  uSky: { value: new THREE.Color(0.7, 0.8, 0.9) },
  uFacade: { value: null as THREE.Texture | null },
  uBays: { value: FACADE_BAYS.map(([w, h]) => new THREE.Vector2(w, h)) },
};

export const buildingMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
buildingMaterial.onBeforeCompile = (shader) => {
  if (!buildingUniforms.uFacade.value) buildingUniforms.uFacade.value = createFacadeAtlas();
  Object.assign(shader.uniforms, buildingUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
attribute vec2 fuv;
attribute float style;
varying vec2 vFuv;
varying float vStyle;
varying vec3 vWPos;
varying vec3 vWNor;`)
    .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
vFuv = fuv;
vStyle = style;
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vWNor = normalize(mat3(modelMatrix) * normal);`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
varying vec2 vFuv;
varying float vStyle;
varying vec3 vWPos;
varying vec3 vWNor;
uniform float uNight;
uniform vec3 uSky;
uniform sampler2D uFacade;
uniform vec2 uBays[8];
float winMask = 0.0; float winRnd = 0.0; float farFade = 0.0; float shopLit = 0.0; vec3 glassGlow = vec3(0.0);
float h21(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`)
    .replace('#include <color_fragment>', `#include <color_fragment>
{
  float st = floor(vStyle + 0.5);
  if (st < 7.5) {
    float s = st;
    // ground-floor shops on main-street buildings
    if (vWPos.y < 4.6 && vFuv.y < 4.6 && (s == 1.0 || s == 2.0 || s == 5.0 || s == 6.0)) s = 7.0;
    vec2 bay = uBays[int(s)];
    vec2 cu = vec2(vFuv.x / bay.x, (vFuv.y - (s == 7.0 ? 0.0 : 0.3)) / bay.y);
    vec2 cellOrigin = vec2(mod(s, 4.0), floor(s / 4.0));
    vec2 scale = vec2(0.25, 0.5) * 0.96;
    vec2 auv = cellOrigin * vec2(0.25, 0.5) + vec2(0.005, 0.01) + fract(cu) * scale;
    vec4 tex = textureGrad(uFacade, auv, dFdx(cu) * scale, dFdy(cu) * scale);
    // fade fine detail to an average in the distance (no shimmering)
    float far = smoothstep(0.25, 0.6, max(length(dFdx(cu)), length(dFdy(cu))));
    float g = mix(tex.g, 0.35, far);
    float red = mix(tex.r, 0.62, far);
    winRnd = h21(floor(cu) + floor(vWNor.xz * 5.0 + 0.5) * 17.0 + floor(vWPos.y / 400.0));
    vec3 wallC = diffuseColor.rgb * (0.5 + 0.75 * red);
    vec3 V = normalize(cameraPosition - vWPos);
    float fres = pow(1.0 - clamp(dot(V, vWNor), 0.0, 1.0), 3.0);
    vec3 interior = mix(vec3(0.03, 0.045, 0.06), vec3(0.12, 0.11, 0.1), step(0.7, winRnd));
    // what the glass reflects: sky when the reflection points up, the street/city otherwise
    vec3 R = reflect(-V, vWNor);
    vec3 env = mix(vec3(0.09, 0.095, 0.1), uSky, smoothstep(-0.02, 0.35, R.y));
    vec3 refl = env * (0.12 + 0.5 * fres) * (1.0 - uNight * 0.85);
    vec3 glass = interior;
    if (st == 0.0 || st == 6.0) glass = mix(glass, diffuseColor.rgb * 0.35, 0.5);
    diffuseColor.rgb = mix(wallC, glass, g);
    glassGlow = refl * g;
    winMask = g * step(0.5, tex.g + far);
    shopLit = s == 7.0 ? 1.0 : 0.0;
    farFade = far;
  } else if (st < 253.5) {
    // plain (hand-made landmarks)
  } else if (st < 254.5) {
    // flat roof: gravel and patches
    float n = h21(floor(vWPos.xz * 0.9)) * 0.6 + h21(floor(vWPos.xz * 0.15)) * 0.4;
    diffuseColor.rgb *= 0.8 + 0.3 * n;
  } else {
    // shingles: rows down the slope
    float rowLine = step(0.18, fract(vWPos.y * 4.0));
    diffuseColor.rgb *= (0.78 + 0.2 * rowLine) * (0.9 + 0.2 * h21(floor(vWPos.xz * 3.0)));
  }
}`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  totalEmissiveRadiance += glassGlow;
  // about a quarter of office/condo windows lit, warm and dim (bright white panes look fake and bloom out)
  float on = step(shopLit > 0.5 ? 0.15 : 0.72, winRnd) * winMask * uNight * (1.0 - 0.6 * farFade);
  vec3 warm = mix(vec3(1.0, 0.62, 0.3), vec3(0.9, 0.78, 0.6), fract(winRnd * 7.3));
  totalEmissiveRadiance += warm * on * (shopLit > 0.5 ? 0.8 : 0.18 + 0.27 * fract(winRnd * 3.1));
}`);
};
