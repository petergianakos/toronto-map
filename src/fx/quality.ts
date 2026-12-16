// Picks graphics settings for the device and steps down if the frame rate drops.
import { isTouchDevice } from '../ui/touch';

export interface QualityLevel {
  name: string;
  dpr: number;
  radius: number; // chunk ring: 2 = 5x5, 1 = 3x3
  fogNear: number;
  fogFar: number;
  bloom: boolean;
  shadows: number; // sun shadow map size (0 = off)
}

export const LEVELS: QualityLevel[] = [
  { name: 'low', dpr: 0.75, radius: 1, fogNear: 180, fogFar: 520, bloom: false, shadows: 0 },
  { name: 'medium', dpr: 1, radius: 2, fogNear: 350, fogFar: 1050, bloom: false, shadows: 1024 },
  { name: 'high', dpr: 1.5, radius: 3, fogNear: 500, fogFar: 1700, bloom: true, shadows: 2048 },
];

export class Quality {
  level: number;
  private frames = 0;
  private time = 0;
  private settle = 4; // seconds to ignore after a change / at start
  onChange?: (q: QualityLevel) => void;

  constructor() {
    const forced = new URLSearchParams(location.search).get('quality');
    const idx = LEVELS.findIndex((l) => l.name === forced);
    const mobile = isTouchDevice() && Math.min(screen.width, screen.height) < 900;
    this.level = idx >= 0 ? idx : mobile ? 1 : 2;
    this.auto = idx < 0;
  }
  auto: boolean;

  get current() {
    return LEVELS[this.level];
  }

  /** Call once per frame with the real frame time. */
  tick(dt: number) {
    if (!this.auto) return;
    if (this.settle > 0) { this.settle -= dt; return; }
    this.frames++;
    this.time += dt;
    if (this.time < 3) return;
    const fps = this.frames / this.time;
    this.frames = 0;
    this.time = 0;
    if (fps < 42 && this.level > 0) {
      this.level--;
      this.settle = 4;
      this.onChange?.(this.current);
    }
  }
}
