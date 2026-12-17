// Getting rid of the browser's bars on phones.
// Android and iPad: real fullscreen on the first tap (browsers only allow it after a tap).
// iPhone: Safari won't let a page go fullscreen, but the game opens with no bars at all when it's
// added to the home screen (see the manifest), so we show a one-time tip explaining how.

const standalone = () =>
  (navigator as any).standalone === true || matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
const canFullscreen = () => !!(document.fullscreenEnabled || (document as any).webkitFullscreenEnabled);
const isFull = () => !!(document.fullscreenElement || (document as any).webkitFullscreenElement);

export function enterFullscreen() {
  if (standalone() || isFull() || !canFullscreen()) return;
  const el = document.documentElement as any;
  const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.();
  Promise.resolve(p)
    .then(() => (screen.orientation as any)?.lock?.('landscape'))
    .catch(() => { /* not allowed here: fine */ });
}

export function setupFullscreen(parent: HTMLElement) {
  if (standalone()) return;
  if (canFullscreen()) {
    // first touch anywhere goes fullscreen; a later exit (swipe, back) is re-entered on the next tap
    window.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') enterFullscreen(); });
    return;
  }
  // iPhone Safari: explain how to get the full screen
  const ios = /iPhone|iPod/.test(navigator.userAgent);
  if (!ios || localStorage.getItem('fsTipSeen')) return;
  const tip = document.createElement('div');
  tip.className = 'fs-tip';
  tip.innerHTML = `
    <b>Play full screen</b>
    <p>Tap the Share button <svg class="ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v8h14v-8"/></svg> in Safari, then <b>Add to Home Screen</b>.
    Open Toronto Drive from your home screen and the browser bars are gone.</p>
    <p class="small">Quick fix for now: tap <b>aA</b> in the address bar, then <b>Hide Toolbar</b>.</p>
    <button>Got it</button>`;
  parent.appendChild(tip);
  tip.querySelector('button')!.addEventListener('pointerup', (e) => {
    e.stopPropagation();
    tip.remove();
    localStorage.setItem('fsTipSeen', '1');
  });
}
