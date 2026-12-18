// Movement input from the keyboard and the on-screen joystick, merged into one
// direction vector. Action presses go out on the bus.

import { bus, shared, uiBusy } from './bus';

const held = new Set<string>();
export const stick = { x: 0, y: 0 };

const MOVE_KEYS: Record<string, [number, number]> = {
  ArrowUp: [0, -1], KeyW: [0, -1],
  ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0],
  ArrowRight: [1, 0], KeyD: [1, 0],
};

function typing(): boolean {
  const el = document.activeElement;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
}

export function initKeyboard() {
  window.addEventListener('keydown', (e) => {
    if (typing()) return;
    if (e.code in MOVE_KEYS) {
      held.add(e.code);
      e.preventDefault();
      return;
    }
    if (e.repeat) return;
    if (e.code === 'KeyE' || e.code === 'Space') {
      e.preventDefault();
      bus.emit('action');
    } else if (e.code === 'Enter') {
      e.preventDefault();
      bus.emit(uiBusy() ? 'action' : 'chat-open');
    } else if (e.code === 'Escape') {
      bus.emit('escape');
    }
  });
  window.addEventListener('keyup', (e) => held.delete(e.code));
  // Losing focus must not leave a key "stuck" down.
  window.addEventListener('blur', () => held.clear());
  document.addEventListener('visibilitychange', () => held.clear());
}

/** Current movement direction, length 0..1. */
export function moveVector(): { x: number; y: number } {
  if (shared.locked || uiBusy()) return { x: 0, y: 0 };
  let x = stick.x;
  let y = stick.y;
  if (!typing()) {
    for (const code of held) {
      x += MOVE_KEYS[code][0];
      y += MOVE_KEYS[code][1];
    }
  }
  const len = Math.hypot(x, y);
  if (len > 1) {
    x /= len;
    y /= len;
  }
  return { x, y };
}
