import './style.css';
import * as THREE from 'three';
import './fx/haze';
import { project } from './world/projection';
import { ChunkStreamer, type MapIndex } from './world/streaming';
import { createGround } from './world/terrain';
import { createLandmarks, updateLandmarks } from './world/landmarks';
import { Sound } from './audio/sound';
import { setupFullscreen } from './ui/fullscreen';
import { buildingUniforms } from './world/buildings';
import { Car } from './player/car';
import { carById } from './player/cars';
import { Garage } from './ui/garage';
import { ChaseCamera } from './player/camera';
import { input, onKey, updateInput } from './player/input';
import { Sky } from './fx/sky';
import { Weather, type WeatherChoice } from './fx/weather';
import { Post } from './fx/post';
import { ReflectionProbe } from './fx/probe';
import { Quality, type QualityLevel } from './fx/quality';
import { Hud } from './ui/hud';
import { MapPainter, Minimap, FullMap, Nav } from './ui/minimap';
import { MapData } from './ui/mapdata';
import { createTouchControls, isTouchDevice } from './ui/touch';
import { Settings } from './ui/settings';
import { Radio, renderPreview } from './audio/radio';
import { NowPlaying } from './ui/nowplaying';
import { loadTextures } from './world/materials';
import { Props } from './world/props';
import { Traffic } from './world/traffic';
import { Pedestrians } from './world/pedestrians';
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
  // streets, names and connections for the map and GPS
  let mapData: MapData;
  try {
    const res = await fetch(`${BASE}map.json`);
    mapData = new MapData(await res.json(), index.places);
  } catch {
    mapData = new MapData({ names: [], nodes: [], ways: [], areas: [], pois: [] }, index.places);
  }
  // real outlines the hand-made landmarks are built on
  let landmarkData: Record<string, any> = {};
  try { landmarkData = await (await fetch(`${BASE}landmarks.json`)).json(); } catch { /* boxes only */ }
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
  createLandmarks(scene, landmarkData);

  const streamer = new ChunkStreamer(scene, index, BASE);
  const props = new Props(scene, streamer);
  const traffic = new Traffic(scene, streamer);
  const peds = new Pedestrians(scene, streamer);
  const car = new Car(scene, carById(localStorage.getItem('car')));
  car.obstacles = (x, z, fx, fz) => props.collideBox(x, z, fx, fz, car.spec.length / 2 - 0.05, car.spec.width / 2 - 0.05);
  const chase = new ChaseCamera(camera, renderer.domElement);
  const post = new Post(renderer, scene, camera);
  const hud = new Hud(document.body);
  const painter = new MapPainter(mapData, index.lake);
  const nav = new Nav(mapData);
  const minimap = new Minimap(painter, nav, document.body);
  /** Nearest ordinary street (not a highway or ramp) and its direction. */
  const nearestRoad = (x: number, z: number) => {
    const s = mapData.nearest(x, z, 600, (s) => s.cls >= 1 && s.cls <= 5);
    if (!s) return null;
    const p = mapData.streets[s.street].pts;
    return { x: s.x, z: s.z, heading: Math.atan2(p[s.seg * 2 + 2] - p[s.seg * 2], -(p[s.seg * 2 + 3] - p[s.seg * 2 + 1])) };
  };

  const [sx, sz] = project(START.lat, START.lon);
  car.place(sx, sz, START.heading);
  const startRoad = nearestRoad(sx, sz);
  if (startRoad && Math.hypot(startRoad.x - sx, startRoad.z - sz) < 60) {
    // keep pointing up Yonge, whichever way the road segment was drawn
    const flip = Math.cos(startRoad.heading - START.heading) < 0 ? Math.PI : 0;
    car.place(startRoad.x, startRoad.z, startRoad.heading + flip);
  }

  const teleport = (x: number, z: number) => {
    const snap = nearestRoad(x, z);
    if (snap) car.place(snap.x, snap.z, snap.heading);
    else car.place(x, z, car.heading);
    streamer.update(car.pos.x, car.pos.y, true);
    chase.snap(car);
    nav.reroute(car.pos.x, car.pos.y);
  };
  const fullmap = new FullMap(painter, nav, document.body, teleport);
  const toggleMap = () => fullmap.toggle({ x: car.pos.x, z: car.pos.y, heading: car.heading });
  // back onto the nearest road, facing along it (R key, or the ↺ button on phones)
  const resetCar = () => {
    const snap = nearestRoad(car.pos.x + car.forward.x * -4, car.pos.y + car.forward.y * -4);
    if (snap) car.place(snap.x, snap.z, snap.heading);
    else car.place(car.pos.x, car.pos.y, car.heading);
    chase.snap(car);
    hud.toast('Back on the road');
  };
  const cycleCam = () => hud.toast(chase.cycle());
  const fastTime = () => {
    sky.speed = sky.speed === 1 ? 30 : 1;
    hud.toast(sky.speed === 1 ? 'Normal time' : 'Fast time ⏩');
  };
  onKey('KeyC', cycleCam);
  onKey('KeyR', resetCar);
  onKey('KeyM', toggleMap);
  onKey('KeyN', fastTime);
  onKey('KeyF', () => hud.toast(chase.toggleFree(car) ? 'Free-fly camera (drag to look, Q/E down/up)' : 'Back in the car'));
  onKey('Escape', () => fullmap.open && fullmap.toggle());
  if (isTouchDevice()) setupFullscreen(document.body);
  if (isTouchDevice()) createTouchControls(document.body, { map: toggleMap, cam: cycleCam, reset: resetCar, garage: () => garage.toggle(), radio: () => radio.next(), time: fastTime, settings: () => settings.toggle() });

  const sound = new Sound();
  // try other engine sounds with ?engine=i4 / i6 / ev in the address (one per car later)
  sound.setEngine(new URLSearchParams(location.search).get('engine') ?? car.spec.engine);
  // the garage: swap cars on the spot (G key, or the car button)
  const garage = new Garage(() => car.spec.id, (c) => {
    car.setSpec(c);
    localStorage.setItem('car', c.id);
    sound.setEngine(c.engine);
    if (probeOn) probe.attach(car.group, true);
    hud.toast(c.name);
  });
  onKey('KeyG', () => garage.toggle());
  // the car radio: T (or the radio button) changes station
  const radio = new Radio(sound);
  const nowPlaying = new NowPlaying(() => radio.next());
  radio.onNowPlaying = (a, b) => nowPlaying.show(a, b);
  onKey('KeyT', () => radio.next());
  const weather = new Weather(scene, sky, sound);
  weather.onChange = (text) => hud.toast(text);
  const settings = new Settings({
    getRadio: () => radio.level,
    setRadio: (level) => radio.setLevel(level),
    getWeather: () => weather.choice,
    setWeather: (w) => weather.set(w as WeatherChoice),
    getSound: () => sound.level,
    setSound: (level) => sound.setLevel(level),
    getQuality: () => (quality.auto ? 'auto' : quality.current.name),
    setQuality: (name) => {
      quality.auto = name === 'auto';
      if (!quality.auto) quality.level = LEVELS.findIndex((l) => l.name === name);
      applyQuality(quality.current);
    },
  });

  const applyQuality = (q: QualityLevel) => {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.dpr));
    sky.fog.near = q.fogNear;
    sky.fog.far = q.fogFar;
    camera.far = sky.fog.far + 150;
    camera.updateProjectionMatrix();
    post.setLevel(LEVELS.indexOf(q));
    sky.setShadows(renderer, q.shadows, q.shadows >= 2048 ? 160 : 110);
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
  };
  applyQuality(quality.current);
  localStorage.removeItem('mode');
  localStorage.removeItem('cesiumToken'); // from the old Real Toronto mode

  // ---- loading screen: wait for the first ring of chunks ----
  const firstWave = streamer.wanted(car.pos.x, car.pos.y).length || 1;
  await new Promise<void>((resolve) => {
    const t0 = performance.now();
    const check = () => {
      const done = streamer.loaded.size;
      loaderFill.style.width = `${10 + (90 * done) / firstWave}%`;
      loaderStatus.textContent = `Building the city… ${done}/${firstWave}`;
      if (done >= firstWave || performance.now() - t0 > 30000) resolve();
      else requestAnimationFrame(check);
    };
    check();
  });
  loader.classList.add('done');
  chase.snap(car);

  // ---- main loop ----
  // live reflections of the surroundings on the player's car (medium and high quality)
  const probe = new ReflectionProbe();
  const probeAt = new THREE.Vector3();
  let probeOn = false;
  const clock = new THREE.Clock();
  let fps = 60;
  const focus = new THREE.Vector3();
  const camDir = new THREE.Vector3();
  let placeTimer = 0;
  let stuckTime = 0;
  let lastErr = 0;
  // if something goes wrong in one frame, say so briefly and keep the game running instead of freezing
  const oops = (where: string, e: unknown) => {
    console.error(where, e);
    const now = performance.now();
    if (now - lastErr > 10000) { lastErr = now; hud.toast(`Glitch in ${where}: ${String((e as Error)?.message ?? e).slice(0, 60)}`); }
  };
  const loop = () => {
    requestAnimationFrame(loop);
    try { frame(); } catch (e) { oops('game', e); }
  };
  const frame = () => {
    const raw = clock.getDelta();
    const dt = Math.min(raw, 1 / 20);
    fps += (1 / Math.max(raw, 1e-3) - fps) * 0.05;
    quality.tick(raw);
    updateInput(dt);
    if (fullmap.open || garage.open) { input.throttle = 0; }
    car.update(dt, sky.night);
    // wedged against something with the pedal down for a few seconds: pop back onto the nearest road
    const pushing = input.throttle !== 0 && !fullmap.open && !chase.free;
    stuckTime = pushing && car.speed < 0.6 ? stuckTime + dt : 0;
    if (stuckTime > 3) { stuckTime = 0; resetCar(); }
    if (car.bump > 6) chase.shake = Math.min(0.8, car.bump * 0.04);
    chase.update(car, dt);
    const fx = chase.free ? camera.position.x : car.pos.x, fz = chase.free ? camera.position.z : car.pos.y;
    focus.y = 0;
    streamer.update(fx, fz);
    ground.follow(fx, fz);
    focus.x = fx; focus.z = fz;
    weather.update(dt, camera, quality.level);
    // rain, snow and fog close in the view
    const q = quality.current;
    sky.fog.near = Math.max(8, q.fogNear * weather.fogMul * weather.fogMul);
    sky.fog.far = Math.max(150, q.fogFar * weather.fogMul);
    car.gripMul = weather.grip;
    sky.update(dt, camera, focus);
    updateLandmarks(performance.now() / 1000, sky.night);
    sky.updateEnv(renderer);
    if ((quality.level > 0) !== probeOn) { probeOn = !probeOn; probe.attach(car.group, probeOn); }
    try {
      props.update(fx, fz, sky.night, performance.now() / 1000);
      camera.getWorldDirection(camDir);
      traffic.update(dt, car.pos.x, car.pos.y, car.vel.x, car.vel.y, quality.level, camDir.x, camDir.z);
      peds.update(chase.free ? 0 : dt, car.pos.x, car.pos.y, car.vel.x, car.vel.y, quality.level, camDir.x, camDir.z);
      // bumping into traffic
      const hit = traffic.collide(car.pos.x, car.pos.y, 1.9, car.vel.x, car.vel.y, car.spec.mass);
      if (hit) {
        car.pos.x += hit.nx * hit.depth;
        car.pos.y += hit.nz * hit.depth;
        const into = car.vel.x * hit.nx + car.vel.y * hit.nz;
        if (into < 0) {
          // a car shares the hit (you keep going, slower); a streetcar stops you dead and throws you back
          const m = car.spec.mass, bounce = hit.heavy ? 1.35 : 1.0, keep = hit.heavy ? 0.6 : Math.min(0.92, 0.82 + (m - 1) * 0.12);
          car.vel.x -= hit.nx * into * bounce;
          car.vel.y -= hit.nz * into * bounce;
          car.vel.multiplyScalar(keep);
          car.yawRate += (Math.random() - 0.5) * Math.min(2, -into * 0.08);
          chase.shake = Math.max(chase.shake, Math.min(1.2, -into * 0.06));
        }
      }
    } catch (e) { oops('traffic', e); }
    car.heal();
    // sound: the car, its crashes, and what's happening in traffic around it
    try {
      camera.getWorldDirection(camDir);
      const l = { x: camera.position.x, z: camera.position.z, rx: -camDir.z, rz: camDir.x };
      const rl = Math.hypot(l.rx, l.rz) || 1;
      l.rx /= rl; l.rz /= rl;
      sound.update(dt, {
        speed: chase.free ? 0 : car.speed, throttle: input.throttle, slip: car.slip, handbrake: input.handbrake,
        gear: car.gear, top: car.spec.maxSpeed, boosting: car.boosting, horn: input.horn && !chase.free, listener: l, paused: fullmap.open || chase.free,
      });
      if (car.bump > 3) sound.crash(car.bump, car.pos.x, car.pos.y, l);
      for (const e of traffic.events) {
        if (e.kind === 'crash') sound.crash(e.power, e.x, e.z, l, e.pitch);
        else sound.honk(e.x, e.z, l, e.pitch, e.power);
      }
    } catch (e) { oops('sound', e); }
    traffic.events.length = 0;
    buildingUniforms.uSky.value.copy(sky.fog.color);
    post.render(sky.night);
    // refresh the car's reflections after the frame (rendering it mid-frame upsets the occlusion pass)
    if (probeOn) probe.update(dt, renderer, scene, probeAt.set(car.pos.x, (car.y || 0) + 1.1, car.pos.y), car.group, sky.dome);
    hud.update(car.speed, sky.clock, fps, car.boostFuel, car.boosting);
    minimap.update(performance.now(), fx, fz, chase.free ? 0 : car.heading, car.speed, sky.clock);
    if (nav.update(fx, fz)) hud.toast('You have arrived 🏁');
    placeTimer -= dt;
    if (placeTimer <= 0) { placeTimer = 1; hud.setPlace(mapData.placeName(fx, fz)); }
  };
  loop();

  // handles for automated screenshots / debugging
  (window as any).__game = { car, garage, chase, sky, streamer, traffic, camera, renderer, scene, quality, teleport, project, peds, post, probe, sound, radio, renderPreview, weather };
}

boot();
