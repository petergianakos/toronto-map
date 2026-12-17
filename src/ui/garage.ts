// The garage: pick which car to drive. Your choice is remembered for next time.
import { CARS, type CarSpec } from '../player/cars';

const bar = (v: number) => `<span class="bar"><i style="width:${Math.round(Math.max(0.08, Math.min(1, v)) * 100)}%"></i></span>`;

export class Garage {
  readonly button = document.createElement('button');
  private panel = document.createElement('div');
  open = false;

  constructor(private current: () => string, private pick: (c: CarSpec) => void) {
    this.button.className = 'garage-btn';
    this.button.textContent = '🚗';
    this.button.setAttribute('aria-label', 'Garage');
    this.button.onclick = () => this.toggle();
    this.panel.className = 'garage hidden';
    // rough 0..1 ratings from the handling numbers, for the bars
    const rate = (c: CarSpec) => ({
      speed: (c.maxSpeed - 40) / 26,
      accel: (c.accel - 10) / 14,
      grip: (c.grip - 6) / 6,
      weight: (c.mass - 0.7) / 1.2,
    });
    this.panel.innerHTML = `
      <div class="card">
        <h2>Garage</h2>
        <div class="cars">
          ${CARS.map((c) => {
            const r = rate(c);
            return `<button class="car" data-id="${c.id}">
              <span class="swatch" style="background:#${c.color.toString(16).padStart(6, '0')}"></span>
              <b>${c.name}</b><small>${c.kind}</small>
              <span class="stats">
                <span>Speed</span>${bar(r.speed)}<span>Accel</span>${bar(r.accel)}
                <span>Grip</span>${bar(r.grip)}<span>Weight</span>${bar(r.weight)}
              </span>
            </button>`;
          }).join('')}
        </div>
        <button class="close">Drive</button>
      </div>`;
    document.body.append(this.button, this.panel);
    this.panel.querySelectorAll<HTMLButtonElement>('.car').forEach((b) => (b.onclick = () => {
      const c = CARS.find((x) => x.id === b.dataset.id)!;
      this.pick(c);
      this.refresh();
    }));
    (this.panel.querySelector('.close') as HTMLButtonElement).onclick = () => this.toggle(false);
    this.panel.addEventListener('pointerdown', (e) => { if (e.target === this.panel) this.toggle(false); });
  }

  toggle(force?: boolean) {
    this.open = force ?? !this.open;
    this.panel.classList.toggle('hidden', !this.open);
    if (this.open) this.refresh();
  }

  private refresh() {
    const id = this.current();
    this.panel.querySelectorAll<HTMLButtonElement>('.car').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
  }
}
