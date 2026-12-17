declare module 'n8ao' {
  import type { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
  import type { Scene, Camera } from 'three';
  export class N8AOPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    configuration: Record<string, any>;
    setQualityMode(mode: string): void;
  }
}
