// Combines keyboard and touch into one set of driving controls.
export const input = {
  throttle: 0, // -1..1 (keyboard/touch combined)
  steer: 0, // -1..1, + = right
  handbrake: false,
  boost: false,
  horn: false,
  // raw sources
  keys: new Set<string>(),
  touch: { steer: 0, gas: false, brake: false, drift: false, boost: false, horn: false, active: false },
};

const pressedOnce = new Map<string, () => void>();
export function onKey(code: string, fn: () => void) {
  pressedOnce.set(code, fn);
}

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  input.keys.add(e.code);
  pressedOnce.get(e.code)?.();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => input.keys.delete(e.code));
window.addEventListener('blur', () => input.keys.clear());

let steerSmooth = 0;
export function updateInput(dt: number) {
  const k = input.keys;
  const up = k.has('KeyW') || k.has('ArrowUp') || input.touch.gas;
  const down = k.has('KeyS') || k.has('ArrowDown') || input.touch.brake;
  input.throttle = (up ? 1 : 0) - (down ? 1 : 0);
  const kSteer = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
  if (input.touch.active && Math.abs(input.touch.steer) > 0.02) {
    steerSmooth = input.touch.steer; // the joystick is already analogue
  } else {
    // keyboard steering ramps in and snaps back, so it doesn't feel twitchy
    const rate = kSteer === 0 ? 7 : 4;
    steerSmooth += (kSteer - steerSmooth) * Math.min(1, rate * dt);
  }
  input.steer = steerSmooth;
  input.handbrake = k.has('Space') || input.touch.drift;
  input.boost = k.has('ShiftLeft') || k.has('ShiftRight') || input.touch.boost;
  input.horn = k.has('KeyH') || input.touch.horn;
}
