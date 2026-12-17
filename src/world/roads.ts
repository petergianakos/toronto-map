// Material for everything flat (parks, water, rails, sidewalks, roads, lane markings, the base ground).
// Drawn in painter's order without writing depth, so layers never z-fight. Each vertex carries a surface
// type (SURF in palette.ts) that picks a photo texture: asphalt, paving slabs, grass, gravel…
import * as THREE from 'three';
import { textures, GROUND_SIZE, ATLAS_GLSL } from './materials';
import { buildingUniforms } from './buildings';

export const groundUniforms = {
  uGround: { value: null as THREE.Texture | null },
  uGroundN: { value: null as THREE.Texture | null },
  uGroundSize: { value: GROUND_SIZE },
};

function texturedGround(mat: THREE.MeshLambertMaterial, fixedSurf?: number) {
  mat.onBeforeCompile = (shader) => {
    groundUniforms.uGround.value = textures.ground;
    groundUniforms.uGroundN.value = textures.groundN;
    Object.assign(shader.uniforms, groundUniforms);
    const b = buildingUniforms;
    Object.assign(shader.uniforms, { uWet: b.uWet, uRain: b.uRain, uSnow: b.uSnow, uTime: b.uTime, uNight: b.uNight, uSkyTop: b.uSkyTop, uSkyHor: b.uSkyHor, uSunDir: b.uSunDir, uSunCol: b.uSunCol });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float style;
varying vec3 vWPos;
varying float vSurf;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vSurf = ${fixedSurf !== undefined ? `${fixedSurf}.0` : 'style'};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos;
varying float vSurf;
uniform sampler2D uGround;
uniform sampler2D uGroundN;
uniform float uGroundSize[4];
uniform float uTime; uniform float uNight;
uniform float uWet; uniform float uRain; uniform float uSnow;
uniform vec3 uSkyTop; uniform vec3 uSkyHor; uniform vec3 uSunDir; uniform vec3 uSunCol;
vec3 bumpN = vec3(0.0);
vec3 waterGlow = vec3(0.0);
${ATLAS_GLSL}
float h21(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
// small wind-driven waves: three layers of noise drifting in different directions
float waveH(vec2 p) {
  float t = uTime;
  return vnoise(p * 0.35 + t * vec2(0.22, 0.08)) * 0.55 + vnoise(p * 1.1 - t * vec2(0.12, 0.3)) * 0.3 + vnoise(p * 3.3 + t * vec2(0.45, -0.25)) * 0.15;
}
vec3 groundTex(float cell, vec2 p) {
  vec2 uv = p / uGroundSize[int(cell)];
  vec3 n = unpackN(atlasCell(uGroundN, vec2(2.0), cell, uv));
  bumpN = normalize(vec3(n.x, n.z, n.y));
  return atlasCell(uGround, vec2(2.0), cell, uv).rgb;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float s = floor(vSurf + 0.5);
  vec2 p = vWPos.xz;
  vec3 vc = diffuseColor.rgb;
  float big = vnoise(p / 23.0) * 0.6 + vnoise(p / 7.0) * 0.4; // large-scale wear and patches
  if (s == 1.0) {
    // asphalt: photo, tinted a little by road class, with patched/worn areas
    vec3 a = groundTex(0.0, p);
    float al = dot(a, vec3(0.3, 0.55, 0.15));
    a = mix(vec3(al), a, 0.35);                 // grey, not brown
    a = mix(vec3(0.1), a, 0.55);                // soften the cracks
    diffuseColor.rgb = a * (0.85 + 0.3 * big) * mix(vec3(1.0), vc / vec3(0.09), 0.3);
  } else if (s == 2.0) {
    // light grey concrete slabs, like Toronto sidewalks
    vec3 a = groundTex(1.0, p);
    diffuseColor.rgb = vec3(dot(a, vec3(0.3, 0.55, 0.15))) * vec3(1.0, 0.99, 0.96) * 1.9 * (0.92 + 0.16 * big);
  } else if (s == 3.0) {
    diffuseColor.rgb = groundTex(3.0, p * 1.7) * 1.9;
  } else if (s == 4.0) {
    // grass, darker for woods; dry patches
    vec3 gr = groundTex(2.0, p);
    diffuseColor.rgb = gr * vec3(0.58, 0.8, 0.46) * mix(vec3(1.0), vc / vec3(0.2, 0.42, 0.1), 0.4) * (0.8 + 0.3 * big);
  } else if (s == 5.0) {
    // water: rippling mirror of the sky with sun glints; deep green-blue underneath (Lake Ontario)
    vec3 V = normalize(cameraPosition - vWPos);
    float dist = length(cameraPosition - vWPos);
    float e = 0.25;
    float k = 0.9 * (1.0 - smoothstep(40.0, 450.0, dist)) + 0.08;
    float dx = waveH(p + vec2(e, 0.0)) - waveH(p - vec2(e, 0.0));
    float dz = waveH(p + vec2(0.0, e)) - waveH(p - vec2(0.0, e));
    vec3 N = normalize(vec3(-dx * k / (2.0 * e), 1.0, -dz * k / (2.0 * e)));
    vec3 R = reflect(-V, N);
    R.y = abs(R.y);
    float fres = 0.02 + 0.98 * pow(1.0 - clamp(dot(V, N), 0.0, 1.0), 5.0);
    vec3 sky = mix(uSkyHor, uSkyTop, pow(R.y, 0.5));
    float sd = max(dot(R, normalize(uSunDir)), 0.0);
    vec3 glint = uSunCol * (pow(sd, 350.0) * 10.0 + pow(sd, 30.0) * 0.25) * (1.0 - uNight);
    diffuseColor.rgb = vec3(0.025, 0.07, 0.075) * (1.0 - fres);
    waterGlow = sky * fres * 0.9 + glint;
    bumpN = N;
  } else if (s == 6.0) {
    diffuseColor.rgb = groundTex(3.0, p * 2.0) * vc * 3.0;
  } else if (s == 7.0) {
    // painted lines: worn by traffic
    vec3 a = groundTex(0.0, p);
    diffuseColor.rgb = mix(vc, a, smoothstep(0.55, 0.9, vnoise(p * 1.3)) * 0.6) * (0.85 + 0.3 * dot(a, vec3(3.0)));
    bumpN = vec3(0.0);
  } else if (s == 8.0) {
    // the open ground between everything: tired urban lawn with worn, earthy patches
    vec3 gr = groundTex(2.0, p) * vec3(0.6, 0.76, 0.48);
    vec3 dirt = groundTex(3.0, p) * 1.1;
    vec3 lawn = mix(gr, dirt, smoothstep(0.62, 0.85, big) * 0.7) * 0.85;
    // downtown, the space between buildings is paved (plazas, forecourts, lanes); parks stay green
    float core = length((p - vec2(-200.0, -900.0)) / vec2(1500.0, 2100.0));
    float paved = 1.0 - smoothstep(0.85, 1.1, core);
    if (paved > 0.0) {
      vec3 n0 = bumpN;
      vec3 a = groundTex(1.0, p * 0.7);
      vec3 pave = vec3(dot(a, vec3(0.3, 0.55, 0.15))) * vec3(0.98, 0.97, 0.94) * 1.65 * (0.85 + 0.25 * big);
      diffuseColor.rgb = mix(lawn, pave, paved);
      bumpN = normalize(mix(n0, bumpN, paved));
    } else diffuseColor.rgb = lawn;
  }
  if (s != 5.0 && uWet > 0.01) {
    // wet streets: darker, with a sheen of reflected sky and puddles that ripple in the rain
    float hard = (s == 1.0 || s == 2.0 || s == 6.0 || s == 7.0) ? 1.0 : (s == 8.0 ? 0.55 : 0.2);
    float puddle = smoothstep(0.58, 0.8, vnoise(p / 3.3) * 0.7 + vnoise(p / 0.8) * 0.3) * hard * uWet;
    float w = uWet * hard;
    diffuseColor.rgb *= 1.0 - 0.5 * w - 0.25 * puddle;
    vec3 N = vec3(0.0, 1.0, 0.0);
    if (uRain > 0.01) {
      // raindrop rings: noise flickering fast in time
      float rx = vnoise(p * 5.0 + uTime * vec2(4.1, -3.3)) - 0.5, rz = vnoise(p * 5.0 + vec2(17.0) - uTime * vec2(3.7, 4.3)) - 0.5;
      float pm = smoothstep(0.05, 0.3, puddle) * uRain * 0.2;
      N = normalize(vec3(rx * pm, 1.0, rz * pm));
    }
    vec3 V = normalize(cameraPosition - vWPos);
    vec3 R = reflect(-V, N);
    R.y = abs(R.y);
    float fres = 0.03 + 0.97 * pow(1.0 - clamp(dot(V, N), 0.0, 1.0), 5.0);
    vec3 sky = mix(uSkyHor, uSkyTop, pow(R.y, 0.5));
    float sd = max(dot(R, normalize(uSunDir)), 0.0);
    // at night the wet street glows with the orange of the street lights and the city
    vec3 refl = sky * (1.0 - uNight * 0.5) + uSunCol * pow(sd, 160.0) * 3.0 * (1.0 - uNight) + vec3(1.0, 0.6, 0.28) * 0.1 * uNight;
    waterGlow += refl * fres * (w * 0.16 + puddle * 0.6);
    if (puddle > 0.35) bumpN = N;
  }
  if (s != 5.0 && uSnow > 0.01) {
    // snow: deep on lawns and sidewalks; on roads, grey slush with the lanes partly showing through
    float n = vnoise(p / 2.1) * 0.6 + vnoise(p * 1.9) * 0.4;
    bool road = s == 1.0 || s == 7.0;
    float cover = road ? 0.25 + 0.5 * smoothstep(0.35, 0.75, n) : 0.97;
    vec3 snow = road ? vec3(0.62, 0.63, 0.66) * (0.85 + 0.25 * n) : vec3(0.88, 0.9, 0.95) * (0.93 + 0.08 * n);
    diffuseColor.rgb = mix(diffuseColor.rgb, snow, uSnow * cover);
    if (!road) bumpN = normalize(mix(bumpN == vec3(0.0) ? vec3(0.0, 1.0, 0.0) : bumpN, vec3(0.0, 1.0, 0.0), uSnow * 0.8));
  }
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (bumpN != vec3(0.0)) normal = normalize((viewMatrix * vec4(bumpN, 0.0)).xyz);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += waterGlow;`);
  };
  return mat;
}

export const flatMaterial = texturedGround(new THREE.MeshLambertMaterial({
  vertexColors: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  flatShading: true, // flat layers have no normals; derive 'up' in the shader
}));

export function groundMaterial(color: THREE.Color) {
  return texturedGround(new THREE.MeshLambertMaterial({ color, depthWrite: false }), 8);
}
