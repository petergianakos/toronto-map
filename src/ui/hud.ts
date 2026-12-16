// Speedometer, clock, neighbourhood label, toasts, controls help, attribution.
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

export class Hud {
  readonly root: HTMLElement;
  private speedNum: HTMLElement;
  private speedArc: SVGPathElement;
  private clock: HTMLElement;
  private place: HTMLElement;
  private toastEl: HTMLElement;
  private fps: HTMLElement;
  private placeName = '';
  private toastTimer = 0;
  private placeTimer = 0;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'hud';
    if (isTouch) this.root.classList.add('touch');
    this.root.innerHTML = `
      <div class="place"></div>
      <div class="speedo">
        <svg viewBox="0 0 100 100"><path class="track" d="M18 78 A40 40 0 1 1 82 78"/><path class="fill" d="M18 78 A40 40 0 1 1 82 78"/></svg>
        <div class="num">0</div><div class="unit">km/h</div>
      </div>
      <div class="clock">17:30</div>
      <div class="toast"></div>
      <div class="help">${isTouch ? '' : 'WASD / arrows drive · Space drift · C camera · M map · N fast time · F free-fly'}</div>
      <div class="attrib"><span class="tiles-credit"></span>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a></div>
      <div class="fps"></div>
      <div class="rotate-hint">↻ Turn your phone sideways for the best view <button>OK</button></div>`;
    parent.appendChild(this.root);
    const q = (s: string) => this.root.querySelector(s) as HTMLElement;
    this.speedNum = q('.speedo .num');
    this.speedArc = this.root.querySelector('.speedo .fill') as SVGPathElement;
    this.clock = q('.clock');
    this.place = q('.place');
    this.toastEl = q('.toast');
    this.fps = q('.fps');
    const hint = q('.rotate-hint');
    hint.querySelector('button')!.addEventListener('click', () => hint.classList.add('dismissed'));
    if (!new URLSearchParams(location.search).has('debug')) this.fps.style.display = 'none';
  }

  update(speedMs: number, clock: string, fps: number) {
    const kmh = Math.round(speedMs * 3.6);
    this.speedNum.textContent = String(kmh);
    const len = 188; // approx arc length
    this.speedArc.style.strokeDasharray = `${Math.min(1, kmh / 200) * len} ${len}`;
    this.clock.textContent = clock;
    this.fps.textContent = `${fps.toFixed(0)} fps`;
  }

  setTilesCredit(active: boolean, text: string) {
    const el = this.root.querySelector('.tiles-credit') as HTMLElement;
    const t = active ? `3D: Google${text ? ' · ' + text : ''} · Cesium ion · ` : '';
    if (el.textContent !== t) el.textContent = t;
  }

  setPlace(name: string) {
    if (!name || name === this.placeName) return;
    this.placeName = name;
    this.place.textContent = name;
    this.place.classList.remove('show');
    void this.place.offsetWidth; // restart the fade animation
    this.place.classList.add('show');
    clearTimeout(this.placeTimer);
    this.placeTimer = window.setTimeout(() => this.place.classList.remove('show'), 4000);
  }

  toast(text: string) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), 1600);
  }
}

/** Nearest named neighbourhood (falls back to the larger district name). */
export function placeAt(places: [string, number, number, number][], x: number, z: number): string {
  let best = '', bd = 2200 ** 2, sub = '', sd = 6000 ** 2;
  for (const [name, px, pz, type] of places) {
    const d = (px - x) ** 2 + (pz - z) ** 2;
    if (type === 0 && d < bd) { bd = d; best = name; }
    if (type === 1 && d < sd) { sd = d; sub = name; }
  }
  return best || sub;
}
