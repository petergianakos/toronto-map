// On-screen joystick and buttons for phones and tablets.
import { input } from '../player/input';

export function isTouchDevice() {
  return matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}

export function createTouchControls(parent: HTMLElement, actions: { map: () => void; cam: () => void; reset: () => void; garage: () => void; radio: () => void; time: () => void; settings: () => void }) {
  const root = document.createElement('div');
  root.id = 'touch';
  root.innerHTML = `
    <div class="stick"><div class="knob"></div></div>
    <div class="pedals">
      <button class="btn boost" data-k="boost">BOOST</button>
      <button class="btn horn" data-k="horn">HORN</button>
      <button class="btn drift" data-k="drift">DRIFT</button>
      <button class="btn brake" data-k="brake">BRAKE</button>
      <button class="btn gas" data-k="gas">GAS</button>
    </div>
    <div class="tools">
      <button class="btn small" data-a="reset" title="Back on the road">↺</button>
      <button class="btn small" data-a="garage" title="Garage">🚗</button>
      <button class="btn small" data-a="radio" title="Radio station">📻</button>
      <button class="btn small" data-a="cam">CAM</button>
      <button class="btn small" data-a="time">☀︎</button>
      <button class="btn small" data-a="map">MAP</button>
      <button class="btn small" data-a="settings">⚙</button>
    </div>`;
  parent.appendChild(root);
  input.touch.active = true;

  // joystick: horizontal = steering
  const stick = root.querySelector('.stick') as HTMLElement;
  const knob = root.querySelector('.knob') as HTMLElement;
  let stickId: number | null = null;
  const moveStick = (e: PointerEvent) => {
    const r = stick.getBoundingClientRect();
    const rad = r.width / 2;
    let dx = e.clientX - (r.left + rad), dy = e.clientY - (r.top + rad);
    const d = Math.hypot(dx, dy);
    if (d > rad) { dx *= rad / d; dy *= rad / d; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const s = dx / rad;
    input.touch.steer = Math.sign(s) * Math.min(1, Math.abs(s) * 1.15) ** 1.3;
  };
  stick.addEventListener('pointerdown', (e) => { stickId = e.pointerId; stick.setPointerCapture(e.pointerId); moveStick(e); });
  stick.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) moveStick(e); });
  const endStick = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return;
    stickId = null;
    knob.style.transform = '';
    input.touch.steer = 0;
  };
  window.addEventListener('pointerup', endStick);
  window.addEventListener('pointercancel', endStick);

  const clears: (() => void)[] = [];
  // hold buttons: each remembers which fingers are on it, and lets go when that finger lifts anywhere
  root.querySelectorAll<HTMLElement>('[data-k]').forEach((b) => {
    const k = b.dataset.k as 'gas' | 'brake' | 'drift' | 'boost' | 'horn';
    const fingers = new Set<number>();
    const sync = () => { input.touch[k] = fingers.size > 0; b.classList.toggle('down', fingers.size > 0); };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { b.setPointerCapture(e.pointerId); } catch { /* some browsers refuse: the window listener below still catches the lift */ }
      fingers.add(e.pointerId); sync();
    });
    const off = (e: PointerEvent) => { if (fingers.delete(e.pointerId)) sync(); };
    window.addEventListener('pointerup', off);
    window.addEventListener('pointercancel', off);
    clears.push(() => { fingers.clear(); sync(); });
  });
  // if the page loses focus (a call, the app switcher), let go of everything
  const releaseAll = () => clears.forEach((c) => c());
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
  root.querySelectorAll<HTMLElement>('[data-a]').forEach((b) => {
    // touchstart is cancelled below (no page zoom), so taps never become clicks: act on finger-up
    b.addEventListener('pointerup', (e) => { e.preventDefault(); actions[b.dataset.a as keyof typeof actions](); });
  });
  // stop the page from scrolling or zooming while playing
  root.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  return root;
}
