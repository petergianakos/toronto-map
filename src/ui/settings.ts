// Settings panel: graphics quality.

export interface SettingsHandlers {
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
        <div class="label">Quality</div>
        <div class="seg quality">
          <button data-q="auto">Auto</button><button data-q="low">Low</button><button data-q="medium">Medium</button><button data-q="high">High</button>
        </div>
        <button class="close">Done</button>
      </div>`;
    document.body.append(this.button, this.panel);
    this.panel.querySelectorAll<HTMLButtonElement>('[data-q]').forEach((b) => (b.onclick = () => { h.setQuality(b.dataset.q!); this.refresh(); }));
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
  }
}
