// Settings panel: graphics quality, sound volume, radio volume and the weather.

export interface SettingsHandlers {
  getQuality: () => string;
  setQuality: (q: string) => void;
  getSound: () => string;
  setSound: (level: string) => void;
  getRadio: () => string;
  setRadio: (level: string) => void;
  getWeather: () => string;
  setWeather: (w: string) => void;
}

export class Settings {
  readonly button = document.createElement('button');
  private panel = document.createElement('div');
  open = false;

  constructor(private h: SettingsHandlers) {
    this.button.className = 'settings-btn';
    this.button.textContent = '⚙';
    this.button.setAttribute('aria-label', 'Settings');
    this.button.onclick = () => this.toggle();
    this.panel.className = 'settings hidden';
    this.panel.innerHTML = `
      <div class="card">
        <h2>Settings</h2>
        <div class="label">Quality</div>
        <div class="seg quality">
          <button data-q="auto">Auto</button><button data-q="low">Low</button><button data-q="medium">Medium</button><button data-q="high">High</button>
        </div>
        <div class="label">Sound</div>
        <div class="seg sound">
          <button data-s="off">Off</button><button data-s="low">Low</button><button data-s="medium">Medium</button><button data-s="high">High</button>
        </div>
        <div class="label">Radio</div>
        <div class="seg radio">
          <button data-r="off">Off</button><button data-r="low">Low</button><button data-r="medium">Medium</button><button data-r="high">High</button>
        </div>
        <div class="label">Weather</div>
        <div class="seg weather">
          <button data-w="auto">Auto</button><button data-w="clear">Clear</button><button data-w="rain">Rain</button><button data-w="snow">Snow</button><button data-w="fog">Fog</button>
        </div>
        <button class="close">Done</button>
      </div>`;
    document.body.append(this.button, this.panel);
    this.panel.querySelectorAll<HTMLButtonElement>('[data-q]').forEach((b) => (b.onclick = () => { h.setQuality(b.dataset.q!); this.refresh(); }));
    this.panel.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((b) => (b.onclick = () => { h.setSound(b.dataset.s!); this.refresh(); }));
    this.panel.querySelectorAll<HTMLButtonElement>('[data-r]').forEach((b) => (b.onclick = () => { h.setRadio(b.dataset.r!); this.refresh(); }));
    this.panel.querySelectorAll<HTMLButtonElement>('[data-w]').forEach((b) => (b.onclick = () => { h.setWeather(b.dataset.w!); this.refresh(); }));
    (this.panel.querySelector('.close') as HTMLButtonElement).onclick = () => this.toggle();
  }

  toggle(force?: boolean) {
    this.open = force ?? !this.open;
    this.panel.classList.toggle('hidden', !this.open);
    if (this.open) this.refresh();
  }

  refresh() {
    const q = this.h.getQuality();
    this.panel.querySelectorAll<HTMLButtonElement>('[data-q]').forEach((b) => b.classList.toggle('on', b.dataset.q === q));
    const s = this.h.getSound();
    this.panel.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((b) => b.classList.toggle('on', b.dataset.s === s));
    const r = this.h.getRadio();
    this.panel.querySelectorAll<HTMLButtonElement>('[data-r]').forEach((b) => b.classList.toggle('on', b.dataset.r === r));
    const w = this.h.getWeather();
    this.panel.querySelectorAll<HTMLButtonElement>('[data-w]').forEach((b) => b.classList.toggle('on', b.dataset.w === w));
  }
}
