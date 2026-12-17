// The radio's display: station name and song, shown for a few seconds when either changes,
// plus the radio button on computers (phones have it in the button row).
export class NowPlaying {
  private el = document.createElement('div');
  readonly button = document.createElement('button');
  private timer = 0;

  constructor(onClick: () => void) {
    this.el.className = 'nowplaying';
    this.el.innerHTML = '<div class="np-station"></div><div class="np-song"></div>';
    this.button.className = 'radio-btn';
    this.button.textContent = '📻';
    this.button.title = 'Change radio station (T)';
    this.button.onclick = onClick;
    document.body.append(this.el, this.button);
  }

  show(station: string, song: string) {
    (this.el.querySelector('.np-station') as HTMLElement).textContent = station;
    (this.el.querySelector('.np-song') as HTMLElement).textContent = song ? `♪ ${song}` : '';
    this.el.classList.add('on');
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.el.classList.remove('on'), 4500);
  }
}
