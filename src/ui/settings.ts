// Settings panel: Real Toronto vs Game graphics, Cesium key, graphics quality.
export type Mode = 'real' | 'game';

export interface SettingsHandlers {
  getMode: () => Mode;
  setMode: (m: Mode) => void;
  getToken: () => string;
  setToken: (t: string) => void;
  getQuality: () => string;
  setQuality: (q: string) => void;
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
        <div class="label">Graphics</div>
        <div class="seg mode">
          <button data-mode="real">Real Toronto</button>
          <button data-mode="game">Game</button>
        </div>
        <p class="note mode-note"></p>
        <div class="label">Cesium ion key <span class="dim">(needed for Real Toronto)</span></div>
        <div class="row"><input class="key" type="password" placeholder="Paste your key" autocomplete="off" spellcheck="false" /><button class="save">Save</button></div>
        <p class="note">Free at ion.cesium.com. Add "Google Photorealistic 3D Tiles" to your assets, then copy your Default token. It is stored only on this device.</p>
        <div class="label">Quality</div>
        <div class="seg quality">
          <button data-q="auto">Auto</button><button data-q="low">Low</button><button data-q="medium">Medium</button><button data-q="high">High</button>
        </div>
        <button class="close">Done</button>
      </div>`;
    document.body.append(this.button, this.panel);
    this.panel.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => (b.onclick = () => { h.setMode(b.dataset.mode as Mode); this.refresh(); }));
    this.panel.querySelectorAll<HTMLButtonElement>('[data-q]').forEach((b) => (b.onclick = () => { h.setQuality(b.dataset.q!); this.refresh(); }));
    const input = this.panel.querySelector('.key') as HTMLInputElement;
    (this.panel.querySelector('.save') as HTMLButtonElement).onclick = () => { h.setToken(input.value.trim()); input.value = ''; this.refresh(); };
    (this.panel.querySelector('.close') as HTMLButtonElement).onclick = () => this.toggle();
    this.panel.addEventListener('keydown', (e) => e.stopPropagation()); // typing a key shouldn't drive the car
  }

  toggle(force?: boolean) {
    this.open = force ?? !this.open;
    this.panel.classList.toggle('hidden', !this.open);
    if (this.open) this.refresh();
  }

  refresh() {
    const mode = this.h.getMode(), q = this.h.getQuality(), hasKey = !!this.h.getToken();
    this.panel.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    this.panel.querySelectorAll<HTMLButtonElement>('[data-q]').forEach((b) => b.classList.toggle('on', b.dataset.q === q));
    (this.panel.querySelector('.key') as HTMLInputElement).placeholder = hasKey ? 'Key saved ✓ (paste to replace)' : 'Paste your key';
    (this.panel.querySelector('.mode-note') as HTMLElement).textContent = mode === 'real'
      ? 'Real 3D-scanned Toronto. Uses a lot of data: best on Wi-Fi.'
      : 'Hand-built city. Works offline and runs smoothly on any device.';
  }
}
