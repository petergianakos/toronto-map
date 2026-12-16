import './style.css';
import * as THREE from 'three';
import { project } from './world/projection';
import { ChunkStreamer, type MapIndex } from './world/streaming';
import { createGround } from './world/terrain';
import { createLandmarks, updateLandmarks } from './world/landmarks';
import { buildingUniforms } from './world/buildings';
import { Car } from './player/car';
import { ChaseCamera } from './player/camera';
import { input, onKey, updateInput } from './player/input';
import { Sky } from './fx/sky';
import { Post } from './fx/post';
import { Quality, type QualityLevel } from './fx/quality';
import { Hud, placeAt } from './ui/hud';
import { MapRenderer, Minimap, FullMap } from './ui/minimap';
import { createTouchControls, isTouchDevice } from './ui/touch';
import { Settings, type Mode } from './ui/settings';
import { loadTextures } from './world/materials';
import { Props } from './world/props';
import { Traffic } from './world/traffic';
import { Photoreal, getStoredToken, tileTint } from './world/photoreal';
import { LEVELS } from './fx/quality';

const BASE = import.meta.env.BASE_URL;
const loader = document.getElementById('loader')!;
const loaderFill = loader.querySelector('.fill') as HTMLElement;
const loaderStatus = loader.querySelector('.status') as HTMLElement;

// Start at Yonge & Front, pointing up Yonge St (the grid is turned ~17° from north).
const START = { lat: 43.64705, lon: -79.37745, heading: THREE.MathUtils.degToRad(-17) };

async function boot() {
  let index: MapIndex;
  try {
    const res = await fetch(`${BASE}index.json`);
    if (!res.ok) throw new Error(String(res.status));
    index = await res.json();
  } catch {
    loaderStatus.innerHTML = 'Map data is missing.<br>Run <code>npm run fetch</code> then <code>npm run bake</code>.';
    return;
  }
  loaderFill.style.width = '10%';

  const app = document.getElementById('app')!;
  const quality = new Quality();
  const renderer = new THREE.WebGLRenderer({ antialias: quality.level >= 2, powerPreference: 'high-performance' });
  loadTextures(renderer);
  renderer.domElement.className = 'view';
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  app.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.5, 1200);
  const sky = new Sky(scene);
  const ground = createGround();
  scene.add(ground.mesh);
  const landmarks = createLandmarks(scene);

  const streamer = new ChunkStreamer(scene, index, BASE);
  const props = new Props(scene, streamer);
  const traffic = new Traffic(scene, streamer);
  const car = new Car(scene);
  const chase = new ChaseCamera(camera, renderer.domElement);
  const post = new Post(renderer, scene, camera);
  const hud = new Hud(document.body);
  const mapRenderer = new MapRenderer(index, streamer);
  const minimap = new Minimap(mapRenderer, document.body);

  const [sx, sz] = project(START.lat, START.lon);
  car.place(sx, sz, START.heading);
  const startRoad = mapRenderer.nearestRoad(sx, sz);
  if (startRoad && Math.hypot(startRoad.x - sx, startRoad.z - sz) < 60) {
    // keep pointing up Yonge, whichever way the road segment was drawn
    const flip = Math.cos(startRoad.heading - START.heading) < 0 ? Math.PI : 0;
    car.place(startRoad.x, startRoad.z, startRoad.heading + flip);
  }

  const teleport = (x: number, z: number) => {
    const snap = mapRenderer.nearestRoad(x, z);
    if (snap) car.place(snap.x, snap.z, snap.heading);
    else car.place(x, z, car.heading);
    if (mode === 'real') photo?.update(car.pos.x, car.pos.y);
    streamer.update(car.pos.x, car.pos.y, true);
    chase.snap(car);
  };
  const fullmap = new FullMap(mapRenderer, document.body, teleport);
  const toggleMap = () => fullmap.toggle({ x: car.pos.x, z: car.pos.y, heading: car.heading });
  const cycleCam = () => hud.toast(chase.cycle());
  const fastTime = () => {
    const normal = mode === 'real' ? 0.1 : 1;
    sky.speed = sky.speed === normal ? 30 : normal;
    hud.toast(sky.speed === normal ? 'Normal time' : 'Fast time ⏩');
  };
  onKey('KeyC', cycleCam);
  onKey('KeyM', toggleMap);
  onKey('KeyN', fastTime);
  onKey('KeyF', () => hud.toast(chase.toggleFree(car) ? 'Free-fly camera (drag to look, Q/E down/up)' : 'Back in the car'));
  onKey('Escape', () => fullmap.open && fullmap.toggle());
  if (isTouchDevice()) createTouchControls(document.body, { map: toggleMap, cam: cycleCam, time: fastTime, settings: () => settings.toggle() });

  // ---- Real Toronto (3D tiles) vs Game graphics ----
  let token = getStoredToken();
  let mode: Mode = 'game';
  let photo: Photoreal | null = null;
  let photoStarted = 0;
  const mobile = isTouchDevice() && Math.min(screen.width, screen.height) < 900;
  const setMode = (m: Mode, silent = false) => {
    if (m === 'real' && !token) {
      settings.toggle(true);
      hud.toast('Add a Cesium key first');
      m = 'game';
    }
    mode = m;
    localStorage.setItem('mode', m);
    const real = m === 'real';
    if (real && !photo) {
      photo = new Photoreal(scene, token, camera, renderer, mobile);
      photoStarted = performance.now();
    }
    photo?.setVisible(real);
    chase.real = real;
    // the real city is made from daytime photos: keep it in daylight, with a slow clock (N still speeds it up)
    if (real) { if (sky.hours < 8 || sky.hours > 18.5) sky.hours = 13; sky.speed = 0.1; }
    else if (sky.speed < 1) sky.speed = 1;
    streamer.setVisible(!real);
    props.visible = !real;
    traffic.visible = !real;
    ground.mesh.visible = !real;
    landmarks.visible = !real;
    car.ground = real && photo ? (x, z, f) => photo!.groundAt(x, z, f) : undefined;
    car.y = real ? NaN : 0;
    car.pitch = 0;
    applyQuality(quality.current);
    hud.setTilesCredit(real, '');
    if (!silent) hud.toast(real ? 'Real Toronto (3D)' : 'Game graphics');
  };
  const settings = new Settings({
    getMode: () => mode,
    setMode: (m) => setMode(m),
    getToken: () => token,
    setToken: (t) => {
      token = t;
      if (t) localStorage.setItem('cesiumToken', t); else localStorage.removeItem('cesiumToken');
      photo?.dispose();
      photo = null;
      if (t) setMode('real');
    },
    getQuality: () => (quality.auto ? 'auto' : quality.current.name),
    setQuality: (name) => {
      quality.auto = name === 'auto';
      if (!quality.auto) quality.level = LEVELS.findIndex((l) => l.name === name);
      applyQuality(quality.current);
    },
  });
  onKey('KeyG', () => setMode(mode === 'real' ? 'game' : 'real'));

  const applyQuality = (q: QualityLevel) => {
    const real = mode === 'real';
    // Real Toronto is heavy to draw: on sharp (Retina) screens draw at most ~1.25x, and skip the glow effects
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, real ? Math.min(q.dpr, 1.25) : q.dpr));
    // the real city looks best with a long, clear view; the hand-built one hides its edge in fog
    sky.fog.near = real ? 1500 : q.fogNear;
    sky.fog.far = real ? 6000 : q.fogFar;
    camera.far = sky.fog.far + 150;
    camera.updateProjectionMatrix();
    post.enabled = q.bloom && !real;
    sky.setShadows(renderer, real ? 0 : q.shadows, q.shadows >= 2048 ? 160 : 110);
    scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) m.needsUpdate = true; });
    streamer.radius = q.radius;
    props.setLevel(LEVELS.indexOf(q));
    streamer.lodFrom = q.radius >= 2 ? 2 : 9;
    resize();
    streamer.update(car.pos.x, car.pos.y, true);
  };
  const resize = () => {
    const dpr = renderer.getPixelRatio();
    renderer.setSize(innerWidth, innerHeight, false);
    post.setSize(innerWidth, innerHeight, dpr);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  quality.onChange = (q) => {
    applyQuality(q);
    hud.toast(`Graphics: ${q.name}`);
    // the real city is heavy: on a struggling device fall back to the hand-built one
    if (mode === 'real' && quality.level === 0) { setMode('game', true); hud.toast('Switched to game graphics for smoother play'); }
  };
  applyQuality(quality.current);
  const wantReal = (localStorage.getItem('mode') ?? 'real') === 'real';
  setMode(token && wantReal && !(mobile && quality.level === 0) ? 'real' : 'game', true);

  // ---- loading screen: wait for the first ring of chunks ----
  const firstWave = streamer.wanted(car.pos.x, car.pos.y).length || 1;
  await new Promise<void>((resolve) => {
    const t0 = performance.now();
    const check = () => {
      const done = streamer.loaded.size;
      loaderFill.style.width = `${10 + (90 * done) / firstWave}%`;
      loaderStatus.textContent = mode === 'real' ? 'Streaming real Toronto in 3D…' : `Building the city… ${done}/${firstWave}`;
      if (mode === 'real' && photo && photo.errors > 0 && photo.loadedModels === 0) {
        setMode('game', true);
        hud.toast("Couldn't load real Toronto - check your key or connection");
      }
      const groundReady = mode !== 'real' || !Number.isNaN(car.y);
      if (mode === 'real') { photo?.update(car.pos.x, car.pos.y); car.update(0.016, 0); }
      if ((done >= firstWave && groundReady) || performance.now() - t0 > 30000) resolve();
      else requestAnimationFrame(check);
    };
    check();
  });
  loader.classList.add('done');
  chase.snap(car);

  // ---- main loop ----
  const clock = new THREE.Clock();
  let fps = 60;
  const focus = new THREE.Vector3();
  let placeTimer = 0;
  const loop = () => {
    const raw = clock.getDelta();
    const dt = Math.min(raw, 1 / 20);
    fps += (1 / Math.max(raw, 1e-3) - fps) * 0.05;
    quality.tick(raw);
    updateInput(dt);
    if (fullmap.open) { input.throttle = 0; }
    car.update(dt, sky.night);
    if (car.bump > 6) chase.shake = Math.min(0.8, car.bump * 0.04);
    chase.update(car, dt);
    const fx = chase.free ? camera.position.x : car.pos.x, fz = chase.free ? camera.position.z : car.pos.y;
    focus.y = 0;
    streamer.update(fx, fz);
    ground.follow(fx, fz);
    focus.x = fx; focus.z = fz;
    if (mode === 'real' && photo) {
      photo.update(fx, fz);
      if (!Number.isNaN(car.y)) focus.y = car.y;
      // day/night: the scanned city has daylight baked in, so tint it
      const d = 1 - sky.night;
      tileTint.value.setRGB(0.3, 0.33, 0.45).lerp(new THREE.Color(1, 1, 1).lerp(sky.sun.color, 0.12), d);
      if (placeTimer <= dt) hud.setTilesCredit(true, photo.attributions());
      // nothing loaded after a while (bad key, offline…)? fall back
      if (photo.loadedModels === 0 && photo.errors > 0 && performance.now() - photoStarted > 15000) {
        setMode('game', true);
        hud.toast("Couldn't load real Toronto - check your key or connection");
      }
    }
    sky.update(dt, camera, focus);
    if (landmarks.visible) updateLandmarks(performance.now() / 1000, sky.night);
    sky.updateEnv(renderer);
    if (mode !== 'real') {
      props.update(fx, fz, sky.night, performance.now() / 1000);
      traffic.update(dt, car.pos.x, car.pos.y, car.vel.x, car.vel.y, quality.level);
      // bumping into traffic
      const hit = traffic.collide(car.pos.x, car.pos.y, 1.9);
      if (hit) {
        car.pos.x += hit.nx * hit.depth;
        car.pos.y += hit.nz * hit.depth;
        const into = car.vel.x * hit.nx + car.vel.y * hit.nz;
        if (into < 0) {
          car.vel.x -= hit.nx * into * 1.3;
          car.vel.y -= hit.nz * into * 1.3;
          car.vel.multiplyScalar(0.7);
          chase.shake = Math.min(0.8, -into * 0.05);
        }
      }
    }
    buildingUniforms.uSky.value.copy(sky.fog.color);
    post.render(sky.night);
    hud.update(car.speed, sky.clock, fps);
    minimap.update(performance.now(), fx, fz, chase.free ? 0 : car.heading);
    placeTimer -= dt;
    if (placeTimer <= 0) { placeTimer = 1; hud.setPlace(placeAt(index.places, fx, fz)); }
    requestAnimationFrame(loop);
  };
  loop();

  // handles for automated screenshots / debugging
  (window as any).__game = { car, chase, sky, streamer, traffic, camera, renderer, scene, quality, teleport, project, setMode, get photo() { return photo; } };
}

boot();
