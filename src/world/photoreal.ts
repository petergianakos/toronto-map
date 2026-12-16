// "Real" mode: Google Photorealistic 3D Tiles streamed through Cesium ion.
// The tiles are re-anchored every couple of km so they line up with the OSM world
// (which uses a flat local projection) to within about a metre.
import * as THREE from 'three';
import { TilesRenderer } from '3d-tiles-renderer';
import { CesiumIonAuthPlugin, ReorientationPlugin, TilesFadePlugin, GLTFExtensionsPlugin } from '3d-tiles-renderer/plugins';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { project, unproject } from './projection';

const GOOGLE_3D_TILES_ASSET = '2275207';
const REANCHOR_DIST = 2000;
const DEG = Math.PI / 180;

export const tileTint = { value: new THREE.Color(1, 1, 1) };

export function getStoredToken(): string {
  const fromUrl = new URLSearchParams(location.search).get('key');
  if (fromUrl) localStorage.setItem('cesiumToken', fromUrl);
  return localStorage.getItem('cesiumToken') || (import.meta.env.VITE_CESIUM_TOKEN as string | undefined) || '';
}

export class Photoreal {
  readonly root = new THREE.Group(); // turns the tiles' frame (x west, z north) into ours (x east, z south)
  readonly tiles: TilesRenderer;
  private reorient: ReorientationPlugin;
  private anchor = { x: Infinity, z: Infinity };
  private raycaster = new THREE.Raycaster();
  private maxAniso: number;
  errors = 0;
  loadedModels = 0;

  constructor(scene: THREE.Scene, token: string, private camera: THREE.PerspectiveCamera, private renderer: THREE.WebGLRenderer, mobile: boolean) {
    const tiles = new TilesRenderer();
    tiles.registerPlugin(new CesiumIonAuthPlugin({ apiToken: token, assetId: GOOGLE_3D_TILES_ASSET, autoRefreshToken: true }));
    const draco = new DRACOLoader().setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
    tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
    tiles.registerPlugin(new TilesFadePlugin());
    this.reorient = new ReorientationPlugin({ lat: 43.6487 * DEG, lon: -79.3817 * DEG, height: 0, recenter: true });
    tiles.registerPlugin(this.reorient);
    // Detail vs. data. errorTarget is how many pixels of error a tile may show before a sharper one is
    // fetched: lower = crisper. Phones use a bit more, and a smaller cache, to stay within memory.
    tiles.errorTarget = mobile ? 10 : 4;
    tiles.lruCache.minBytesSize = (mobile ? 0.2 : 0.5) * 1024 ** 3;
    tiles.lruCache.maxBytesSize = (mobile ? 0.3 : 0.8) * 1024 ** 3;
    // fetch and decode more tiles at once so the sharp ones arrive sooner
    tiles.downloadQueue.maxJobsPerOrigin = mobile ? 8 : 16;
    tiles.parseQueue.maxJobs = mobile ? 2 : 4;
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();
    tiles.setCamera(camera);
    tiles.setResolutionFromRenderer(camera, renderer);
    tiles.addEventListener('load-model', ({ scene: model }) => {
      this.loadedModels++;
      model.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
        if (!m) return;
        m.fog = true;
        // streets are seen at a grazing angle: anisotropic filtering keeps road markings and
        // facades sharp instead of smearing them
        if (m.map) { m.map.anisotropy = this.maxAniso; m.map.needsUpdate = true; }
        m.onBeforeCompile = (s) => {
          s.uniforms.uTileTint = tileTint;
          s.fragmentShader = s.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform vec3 uTileTint;')
            .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= uTileTint;');
        };
        m.needsUpdate = true;
      });
    });
    tiles.addEventListener('load-error', (e) => {
      this.errors++;
      console.warn('3D tiles error', e.error);
    });
    this.tiles = tiles;
    this.root.rotation.y = Math.PI;
    this.root.add(tiles.group);
    scene.add(this.root);
    (this.raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;
  }

  /** Keep the tiles lined up with the OSM world around (x, z). */
  private reanchor(x: number, z: number) {
    const [lat, lon] = unproject(x, z);
    const [ax, az] = project(lat, lon);
    this.reorient.transformLatLonHeightToOrigin(lat * DEG, lon * DEG, 0);
    this.root.position.set(ax, 0, az);
    this.anchor = { x: ax, z: az };
  }

  update(focusX: number, focusZ: number) {
    if (Math.hypot(focusX - this.anchor.x, focusZ - this.anchor.z) > REANCHOR_DIST && this.tiles.root) this.reanchor(focusX, focusZ);
    this.camera.updateMatrixWorld();
    // keep the tile detail matched to the real screen size (window resizes, quality changes)
    this.tiles.setResolutionFromRenderer(this.camera, this.renderer);
    this.tiles.update();
  }

  /** Height of the real ground (road, bridge deck…) under a point, searching down from `fromY`. */
  groundAt(x: number, z: number, fromY: number): number | null {
    this.raycaster.set(new THREE.Vector3(x, fromY, z), new THREE.Vector3(0, -1, 0));
    this.raycaster.far = fromY + 2000;
    const hit = this.raycaster.intersectObject(this.tiles.group, true)[0];
    return hit ? hit.point.y : null;
  }

  attributions(): string {
    const list = this.tiles.getAttributions();
    return list.filter((a) => a.type === 'string').map((a) => String(a.value)).join('; ');
  }

  setVisible(v: boolean) {
    this.root.visible = v;
  }

  dispose() {
    this.root.removeFromParent();
    this.tiles.dispose();
  }
}
