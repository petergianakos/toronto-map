// Building material: facade atlas (windows, brick, glass…), shingle/gravel roofs,
// sky reflections in glass, and windows that light up at night.
import * as THREE from 'three';
import { createFacadeAtlas, FACADE_BAYS } from './facades';
import { textures, WALL_SIZE, WALL_MEAN, ATLAS_GLSL } from './materials';

export const buildingUniforms = {
  uNight: { value: 0 },
  uTime: { value: 0 },
  uWet: { value: 0 },
  uRain: { value: 0 },
  uSnow: { value: 0 },
  uSky: { value: new THREE.Color(0.7, 0.8, 0.9) },
  uSkyTop: { value: new THREE.Color(0.3, 0.5, 0.9) },
  uSkyHor: { value: new THREE.Color(0.7, 0.8, 0.9) },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Color(1, 1, 1) },
  uFacade: { value: null as THREE.Texture | null },
  uBays: { value: FACADE_BAYS.map(([w, h]) => new THREE.Vector2(w, h)) },
  uWalls: { value: null as THREE.Texture | null },
  uWallsN: { value: null as THREE.Texture | null },
  uWallSize: { value: WALL_SIZE },
  uWallMean: { value: WALL_MEAN.map(([r, g, b]) => new THREE.Vector3(r, g, b)) },
};

export const buildingMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
buildingMaterial.onBeforeCompile = (shader) => {
  if (!buildingUniforms.uFacade.value) buildingUniforms.uFacade.value = createFacadeAtlas();
  buildingUniforms.uWalls.value = textures.walls;
  buildingUniforms.uWallsN.value = textures.wallsN;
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
uniform float uWet; uniform float uRain; uniform float uSnow;
uniform float uTime;
uniform vec3 uSky;
uniform vec3 uSkyTop;
uniform vec3 uSkyHor;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform sampler2D uFacade;
uniform vec2 uBays[8];
uniform sampler2D uWalls;
uniform sampler2D uWallsN;
uniform float uWallSize[8];
uniform vec3 uWallMean[8];
vec3 bumpN = vec3(0.0);
float winMask = 0.0; float winRnd = 0.0; float farFade = 0.0; float shopLit = 0.0; vec3 glassGlow = vec3(0.0); float roomShade = 1.0;
float h21(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
${ATLAS_GLSL}
// What a window reflects, looking along R: sky with the sun above, a skyline of other towers near the
// horizon (with lit windows at night), the street below.
vec3 reflectWorld(vec3 R, float seed) {
  float az = atan(R.z, R.x) * 9.0 + seed;
  float id = floor(az);
  float tower = 0.015 + 0.3 * pow(h21(vec2(id, 3.0)), 2.2);
  tower = max(tower, 0.015 + 0.18 * pow(h21(vec2(floor(az * 2.3), 7.0)), 3.0));
  vec3 sky = mix(uSkyHor, uSkyTop, pow(clamp(R.y, 0.0, 1.0), 0.5));
  float sd = max(dot(R, normalize(uSunDir)), 0.0);
  sky += uSunCol * (pow(sd, 900.0) * 4.0 + pow(sd, 40.0) * 0.4) * (1.0 - uNight);
  vec3 bld = mix(vec3(0.16, 0.17, 0.19), uSkyHor * 0.55, 0.45) * (0.7 + 0.5 * h21(vec2(id, 9.0)));
  float lit = step(0.85, h21(floor(vec2(az * 16.0, R.y * 160.0)))) * uNight;
  bld = bld * (1.0 - uNight * 0.8) + vec3(1.0, 0.75, 0.45) * lit * 0.25;
  vec3 col = R.y > tower ? sky : bld;
  if (R.y < 0.0) col = mix(vec3(0.07, 0.07, 0.075) * (1.0 - uNight * 0.6), uSkyHor * 0.3, 0.3);
  return col;
}
// a photo material, re-tinted towards the building's own colour
vec3 photoWall(float cell, vec2 uvM, vec3 tint, float tintAmt, vec3 N, vec3 T, vec3 B) {
  vec2 uv = uvM / uWallSize[int(cell)];
  vec3 c = atlasCell(uWalls, vec2(4.0, 2.0), cell, uv).rgb;
  vec3 n = unpackN(atlasCell(uWallsN, vec2(4.0, 2.0), cell, uv));
  bumpN = normalize(T * n.x * 0.9 + B * n.y * 0.9 + N * n.z);
  // concrete and stucco photos are warm-tinted: keep their texture, take the colour from the building
  if (cell == 4.0 || cell == 5.0) {
    float ml = dot(uWallMean[int(cell)], vec3(0.3, 0.55, 0.15));
    return vec3(dot(c, vec3(0.3, 0.55, 0.15)) / ml) * mix(vec3(ml), tint, tintAmt);
  }
  return c * mix(vec3(1.0), clamp(tint / max(uWallMean[int(cell)], vec3(0.02)), 0.3, 3.0), tintAmt);
}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
{
  float st = floor(vStyle + 0.5);
  // 245: stone with windows all the way down (grand old halls have no shop fronts)
  float noShop = st == 245.0 ? 1.0 : 0.0;
  if (noShop > 0.5) st = 5.0;
  if (st < 7.5) {
    float s = st;
    // ground-floor shops on main-street buildings
    if (noShop < 0.5 && vWPos.y < 4.6 && vFuv.y < 4.6 && (s == 1.0 || s == 2.0 || s == 5.0 || s == 6.0)) s = 7.0;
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
    // which photo material: by style, with variety from the building's colour
    vec3 vc = diffuseColor.rgb;
    float lum = dot(vc, vec3(0.3, 0.55, 0.15));
    float redness = vc.r / max(vc.g, 0.01);
    float cell = 4.0; float tintAmt = 0.85;
    if (s == 2.0) { cell = redness > 1.6 ? 0.0 : 2.0; tintAmt = 0.45; }
    else if (s == 3.0) { cell = lum > 0.42 ? 5.0 : (redness > 1.5 ? 0.0 : 1.0); tintAmt = lum > 0.42 ? 0.9 : 0.4; }
    else if (s == 4.0) { cell = redness > 1.5 ? 2.0 : 4.0; }
    else if (s == 5.0) { cell = 3.0; tintAmt = 0.5; }
    else if (s == 7.0) { tintAmt = 0.15; vc = vec3(0.12); }
    vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), vWNor));
    vec3 wallC = photoWall(cell, vFuv, vc, tintAmt, vWNor, T, vec3(0.0, 1.0, 0.0));
    // window frames / trim from the layout texture
    wallC = mix(wallC, vec3(0.62, 0.62, 0.6) * (0.6 + 0.4 * lum), step(0.88, red) * (1.0 - far) * 0.8);
    vec3 V = normalize(cameraPosition - vWPos);
    // ---- windows with depth: the glass sits back in the wall, and behind it is a real room ----
    // which way the facade's u runs along the wall, so the room lines up with the window grid
    vec3 dpx = dFdx(vWPos); vec3 dpy = dFdy(vWPos);
    vec3 Tu = (dot(dpx, T) * dFdx(vFuv.x) + dot(dpy, T) * dFdy(vFuv.x)) < 0.0 ? -T : T;
    // the view ray in wall space: x along the wall, y up, z into the building
    vec3 rd = vec3(dot(-V, Tu), -V.y, max(dot(V, vWNor), 0.06));
    // recess: where the ray meets the glass 0.22 m back, is it still inside the opening?
    vec2 off = rd.xy * (0.22 / rd.z);
    off *= min(1.0, 0.7 / max(length(off), 1e-4));
    vec2 cu2 = cu + off / bay;
    float g2 = textureGrad(uFacade, cellOrigin * vec2(0.25, 0.5) + vec2(0.005, 0.01) + fract(cu2) * scale, dFdx(cu) * scale, dFdy(cu) * scale).g;
    float jamb = step(0.5, tex.g) * (1.0 - step(0.5, g2)) * (1.0 - far);
    // the room: as wide and tall as the bay, 4.5-6.5 m deep. Find which surface the ray hits.
    vec2 pr = fract(cu2) * bay;
    float D = 4.5 + 2.0 * h21(floor(cu) + 2.0);
    float tx = (rd.x > 0.0 ? bay.x - pr.x : pr.x) / max(abs(rd.x), 1e-4);
    float ty = (rd.y > 0.0 ? bay.y - pr.y : pr.y) / max(abs(rd.y), 1e-4);
    float tz = D / rd.z;
    float tr = min(min(tx, ty), tz);
    vec3 hit = vec3(pr, 0.0) + rd * tr;
    float roomR = h21(floor(cu) + 7.0);
    vec3 paint = mix(vec3(0.78, 0.74, 0.66), vec3(0.62, 0.68, 0.72), step(0.6, roomR)) * (0.8 + 0.3 * h21(floor(cu) + 8.0));
    float shade; vec3 rc;
    if (tr == tz) { shade = 0.55; rc = paint; // back wall, sometimes a picture or a door
      rc *= 1.0 - 0.5 * step(abs(hit.x - bay.x * (0.3 + 0.4 * roomR)), 0.35) * step(abs(hit.y - 1.6), 0.3) * step(0.5, h21(floor(cu) + 12.0));
    } else if (tr == tx) { shade = 0.3; rc = paint; }
    else if (rd.y < 0.0) { shade = 0.22; rc = mix(vec3(0.42, 0.29, 0.18), vec3(0.32, 0.32, 0.34), step(0.5, h21(floor(cu) + 13.0))); }
    else { shade = 0.38; rc = vec3(0.8); rc += 1.2 * step(abs(fract(hit.z / 2.4) - 0.5), 0.12) * step(abs(hit.x - bay.x * 0.5), 0.5); } // ceiling with light panels
    shade *= mix(1.0, 0.3, clamp(hit.z / D, 0.0, 1.0));
    // a desk / sofa standing in the room
    float tf = D * 0.42 / rd.z;
    vec2 hf = pr + rd.xy * tf;
    float fx0 = bay.x * 0.15 + h21(floor(cu) + 14.0) * bay.x * 0.3;
    if (tf < tr && hf.y < 0.8 && hf.x > fx0 && hf.x < fx0 + bay.x * 0.5) {
      rc = mix(vec3(0.2, 0.14, 0.1), vec3(0.25, 0.27, 0.3), step(0.5, roomR)); shade = 0.35;
    }
    vec3 interior = rc * shade * mix(0.8, 1.1, step(0.75, winRnd)) * (1.0 - 0.85 * uNight); // unlit rooms go dark at night
    interior = mix(mix(vec3(0.015, 0.022, 0.03), vec3(0.09, 0.08, 0.07), step(0.75, winRnd)), interior, 1.0 - far);
    roomShade = mix(0.35 + shade * 1.4 + (tr == ty && rd.y > 0.0 ? 0.6 : 0.0), 1.0, far);
    // blinds pulled part-way down in some windows
    interior = mix(interior, vec3(0.32, 0.3, 0.27), step(0.75, h21(floor(cu) + 9.0)) * step(1.0 - fract(cu.y) * 1.6, h21(floor(cu) + 4.0) * 0.6) * (1.0 - far));
    // each pane is a flat mirror set very slightly differently, so reflections break up a little at the joins
    float pane = h21(floor(cu) * 1.7 + 3.1);
    vec3 Np = normalize(vWNor + T * (pane - 0.5) * 0.035 + vec3(0.0, (h21(floor(cu) + 5.0) - 0.5) * 0.025, 0.0) * (1.0 - far));
    vec3 R = reflect(-V, Np);
    // curtain-wall towers have coated, mirror-like glass; ordinary windows reflect less head-on
    float coated = st == 0.0 ? 1.0 : st == 6.0 ? 0.35 : 0.0;
    float f0 = mix(0.045, 0.3, coated);
    float fk = 1.0 - clamp(dot(V, Np), 0.0, 1.0);
    float fres = f0 + (1.0 - f0) * fk * fk * fk * fk * fk;
    vec3 refl = reflectWorld(R, floor(dot(vWPos.xz, vWNor.xz)) * 0.37);
    if (coated > 0.5) refl *= mix(vec3(1.0), diffuseColor.rgb / max(dot(diffuseColor.rgb, vec3(0.33)), 0.05), 0.35);
    refl *= 0.93 + 0.14 * pane;
    vec3 glass = interior * (1.0 - fres);
    if (coated > 0.5) glass = mix(glass, diffuseColor.rgb * 0.25, 0.4) * (1.0 - fres);
    glassGlow = refl * fres * g;
    if (s == 7.0) {
      // shops: lit interiors in each shop's own colours, shelves, and a sign board over the windows
      float shop = floor(cu.x / 2.0);
      vec3 hue = 0.5 + 0.5 * cos(6.2831 * (h21(vec2(shop, 1.0)) + vec3(0.0, 0.33, 0.67)));
      // the same room ray as the windows above, but a shop: shelves of goods on the walls, a tiled
      // floor and strip lights on the ceiling
      vec3 shopIn;
      if (tr == ty && rd.y > 0.0) shopIn = vec3(0.5) + vec3(1.6, 1.55, 1.45) * step(abs(fract(hit.z / 1.6) - 0.5), 0.1) * step(abs(fract(hit.x / 2.0) - 0.5), 0.35);
      else if (tr == ty) shopIn = vec3(0.4, 0.38, 0.36) * (0.85 + 0.15 * step(0.5, fract(floor(hit.x * 1.6) * 0.5 + floor(hit.z * 1.6) * 0.5)));
      else {
        float along = tr == tz ? hit.x : hit.z;
        float shelf = floor(hit.y / 0.42);
        vec3 goods = 0.5 + 0.5 * cos(6.2831 * (h21(vec2(floor(along * 2.2), shelf) + shop * 7.0) + vec3(0.0, 0.33, 0.67)));
        float stocked = step(hit.y, 2.7) * step(0.35, hit.y) * step(0.1, fract(hit.y / 0.42)) * step(0.25, h21(vec2(floor(along * 2.2) + 3.0, shelf) + shop));
        // goods only up close: from a distance they blur into the shelf colour instead of a mosaic
        stocked *= 1.0 - smoothstep(0.08, 0.3, fwidth(vFuv.x) * 2.2);
        shopIn = mix(mix(vec3(0.6, 0.58, 0.55), hue, 0.18), mix(goods, vec3(0.5), 0.5) * 0.7, stocked);
        shopIn *= (tr == tz ? 1.0 : 0.7) * (0.8 + 0.2 * step(0.1, fract(hit.y / 0.42)));
      }
      shopIn *= mix(1.0, 0.6, clamp(hit.z / D, 0.0, 1.0)) * 0.32;
      shopIn = mix(shopIn, vec3(0.16, 0.14, 0.12) + vec3(0.12, 0.11, 0.1) * smoothstep(2.9, 3.4, vFuv.y), far);
      shopIn *= mix(vec3(1.0), hue * 1.4, 0.2);
      // street-level windows mostly show what's inside; the reflection is a faint, darker copy of the street
      float fs = 0.05 + 0.5 * pow(1.0 - clamp(dot(V, Np), 0.0, 1.0), 5.0);
      glass = shopIn * 0.3 * (1.0 - fs);
      glassGlow = (refl * fs * 0.45 + shopIn * 0.5 * (1.0 - fs)) * g;
      roomShade = 1.0;
    }
    // the recess: wall material, in shadow, around the sunk glass
    glass = mix(glass, wallC * 0.45, jamb);
    glassGlow *= 1.0 - jamb;
    roomShade *= 1.0 - jamb;
    diffuseColor.rgb = mix(wallC, glass, g);
    if (s == 7.0 && vFuv.y > 3.7 && vFuv.y < 4.45 && far < 0.9 && h21(vec2(floor(cu.x / 2.0), 11.0)) > 0.25) {
      float shop = floor(cu.x / 2.0);
      float sh = h21(vec2(shop, 6.0));
      vec3 board = sh < 0.33 ? vec3(0.06, 0.06, 0.07) : sh < 0.6 ? vec3(0.55, 0.06, 0.05) : sh < 0.8 ? vec3(0.04, 0.14, 0.3) : vec3(0.75, 0.72, 0.66);
      vec3 ink = sh > 0.8 ? vec3(0.08) : vec3(1.0, 0.95, 0.85);
      // a line of blocky "lettering" across the middle of the sign
      float x = vFuv.x * 2.2;
      float inText = step(abs(fract(cu.x / 2.0) - 0.5), 0.3) * step(3.88, vFuv.y) * step(vFuv.y, 4.27);
      float glyph = step(0.18, fract(x)) * step(fract(x), 0.82) * step(0.3, h21(floor(vec2(x * 3.0, vFuv.y * 13.0)) + shop));
      float letters = inText * glyph * step(0.2, h21(vec2(floor(x), shop)));
      diffuseColor.rgb = mix(board, ink, letters);
      glassGlow = ink * letters * uNight * 0.9 + board * uNight * 0.15;
      winMask = 0.0;
    } else
    winMask = g * step(0.5, tex.g + far);
    bumpN = normalize(mix(bumpN, vWNor, g));
    shopLit = s == 7.0 ? 1.0 : 0.0;
    farFade = far;
  } else if (st >= 246.5 && st < 251.5) {
    // landmark materials without windows: 247 concrete (lit in colour at night), 248 concrete,
    // 249 stone, 250 red brick, 251 copper roof (green patina)
    vec3 T = abs(vWNor.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), vWNor));
    vec3 B = abs(vWNor.y) > 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
    vec2 uvM = abs(vWNor.y) > 0.9 ? vWPos.xz : vFuv;
    if (st == 251.0) {
      float n = h21(floor(uvM * vec2(1.0, 2.5)));
      diffuseColor.rgb *= 0.85 + 0.25 * n;
    } else {
      float cell = st == 249.0 ? 3.0 : st == 250.0 ? 0.0 : 4.0;
      diffuseColor.rgb = photoWall(cell, uvM, diffuseColor.rgb, 0.85, vWNor, T, B);
    }
    if (st == 247.0) {
      // the CN Tower's coloured night lighting, slowly cycling up the shaft
      float h = fract(uTime * 0.03 + vWPos.y * 0.002);
      vec3 hue = clamp(abs(fract(h + vec3(0.0, 0.333, 0.667)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
      glassGlow = hue * uNight * 0.55;
    }
  } else if (st == 252.0) {
    // mirror glass (Royal Bank Plaza gold): mostly reflection, tinted by the glass colour
    vec3 V = normalize(cameraPosition - vWPos);
    vec3 R = reflect(-V, vWNor);
    float fres = pow(1.0 - clamp(dot(V, vWNor), 0.0, 1.0), 2.0);
    vec3 env = mix(vec3(0.12, 0.11, 0.1), uSky, smoothstep(-0.1, 0.4, R.y));
    float band = step(0.15, fract(vWPos.y / 3.6)); // floor lines
    glassGlow = env * diffuseColor.rgb * (0.9 + 1.4 * fres) * (0.8 + 0.2 * band) * (1.0 - uNight * 0.7);
    diffuseColor.rgb *= 0.18;
    winMask = 1.0 - band; winRnd = h21(floor(vec2(vFuv.x / 2.0, vWPos.y / 3.6)));
  } else if (st < 253.5) {
    // plain (hand-made landmarks)
  } else if (st < 254.5) {
    // flat roof: gravel and patches
    float n = h21(floor(vWPos.xz * 0.15));
    diffuseColor.rgb = photoWall(7.0, vWPos.xz, diffuseColor.rgb, 0.7, vWNor, vec3(1.0, 0.0, 0.0), vec3(0.0, 0.0, 1.0)) * (0.85 + 0.25 * n);
  } else {
    // shingles / slate: rows run along the eave, so map the photo along the slope
    vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), vWNor + vec3(0.0, 0.0, 1e-4)));
    vec3 B = normalize(cross(vWNor, T));
    diffuseColor.rgb = photoWall(6.0, vec2(dot(vWPos, T), dot(vWPos, B)), diffuseColor.rgb, 0.8, vWNor, T, B);
  }
  // walls darken where they meet the street (less sky light, splash dirt), and weather with soft
  // vertical streaks under the window sills
  if (abs(vWNor.y) < 0.5) {
    float base = mix(0.55, 1.0, smoothstep(0.0, 2.2, vWPos.y));
    float streak = 1.0 - 0.07 * smoothstep(0.55, 1.0, h21(vec2(floor(vFuv.x * 1.3), 0.0))) * (1.0 - farFade);
    diffuseColor.rgb *= base * streak;
  }
  // weather: rain soaks and darkens the walls; snow settles on roofs, ledges and anything facing up
  if (uWet > 0.0) diffuseColor.rgb *= 1.0 - 0.26 * uWet * (abs(vWNor.y) < 0.5 ? 1.0 : 0.7);
  if (uSnow > 0.0 && vWNor.y > 0.5) {
    float n = h21(floor(vWPos.xz * 0.9));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.92, 0.96) * (0.9 + 0.1 * n), uSnow * smoothstep(0.5, 0.8, vWNor.y) * 0.95);
    winMask *= 1.0 - uSnow;
  }
}`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (bumpN != vec3(0.0)) normal = normalize((viewMatrix * vec4(bumpN, 0.0)).xyz);`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  totalEmissiveRadiance += glassGlow;
  // about a quarter of office/condo windows lit, warm and dim (bright white panes look fake and bloom out)
  float on = step(shopLit > 0.5 ? 0.15 : 0.72, winRnd) * winMask * uNight * (1.0 - 0.6 * farFade);
  vec3 warm = mix(vec3(1.0, 0.62, 0.3), vec3(0.9, 0.78, 0.6), fract(winRnd * 7.3));
  totalEmissiveRadiance += warm * on * roomShade * (shopLit > 0.5 ? 0.16 : 0.16 + 0.22 * fract(winRnd * 3.1));
}`);
};
