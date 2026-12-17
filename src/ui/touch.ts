// On-screen joystick and buttons for phones and tablets.
import { input } from '../player/input';

export function isTouchDevice() {
  return matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}

export function createTouchControls(parent: HTMLElement, actions: { map: () => void; cam: () => void; time: () => void; settings: () => void }) {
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
  stick.addEventListener('pointerup', endStick);
  stick.addEventListener('pointercancel', endStick);

  // hold buttons
  root.querySelectorAll<HTMLElement>('[data-k]').forEach((b) => {
    const k = b.dataset.k as 'gas' | 'brake' | 'drift' | 'boost' | 'horn';
    const on = (e: PointerEvent) => { e.preventDefault(); b.setPointerCapture(e.pointerId); input.touch[k] = true; b.classList.add('down'); };
    const off = () => { input.touch[k] = false; b.classList.remove('down'); };
    b.addEventListener('pointerdown', on);
    b.addEventListener('pointerup', off);
    b.addEventListener('pointercancel', off);
    b.addEventListener('lostpointercapture', off);
  });
  root.querySelectorAll<HTMLElement>('[data-a]').forEach((b) => {
    // touchstart is cancelled below (no page zoom), so taps never become clicks: act on finger-up
    b.addEventListener('pointerup', (e) => { e.preventDefault(); actions[b.dataset.a as 'map' | 'cam' | 'time' | 'settings'](); });
  });
  // stop the page from scrolling or zooming while playing
  root.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  return root;
}
