// Controllers: any pad with the browser's "standard" mapping. This only reads the pad and says what
// it means; relay.js feeds the actions through the same paths as the keyboard.
// Buttons 0-3 are the bottom, right, left and top face buttons; 6 and 7 the triggers; 9 start; 12-15 the d-pad.
const DEAD = 0.15;
const PLAY = { 0: 'Space', 1: 'KeyC', 2: 'KeyE', 6: 'KeyF', 7: 'KeyQ' }; // as on the Portal consoles: right trigger first colour, left trigger second
const TRIGGER = { on: 0.35, off: 0.2 };
export const LOOK = { yaw: 3.6, pitch: 2.3 }; // rad/s with the stick right over, at sensitivity 1

// One round deadzone for both axes, then 0..1 from its edge.
export function stick(x = 0, y = 0) {
  const r = Math.hypot(x, y);
  if (r < DEAD) return [0, 0];
  const k = Math.min(1, (r - DEAD) / (1 - DEAD)) / r;
  return [x * k, y * k];
}

// → poll(pads, now) → { pad, used, move: [x, z], look: [yaw, pitch] per second, play: key codes, menu: [...] }
// play and menu hold presses: buttons down now that were up at the last poll.
export function createPad() {
  let down = [], index = null, repeatAt = 0, dir = null, seen = false;
  const menuDir = (b, [x, y]) => b(12) || y < -0.6 ? 'up' : b(13) || y > 0.6 ? 'down' : b(14) || x < -0.6 ? 'left' : b(15) || x > 0.6 ? 'right' : null;
  return function poll(pads, now) {
    const out = { pad: null, used: false, move: [0, 0], look: [0, 0], play: [], menu: [] };
    const all = [...(pads ?? [])].filter((p) => p?.connected && p.mapping === 'standard');
    const pad = all.find((p) => p.buttons.some((b) => b.pressed)) ?? all.find((p) => p.index === index) ?? all[0];
    if (!pad) { down = []; index = dir = null; seen = false; return out; }
    if (pad.index !== index) { index = pad.index; down = []; seen = false; }
    const held = pad.buttons.map((b, i) => (i === 6 || i === 7 ? (b.value ?? +b.pressed) > (down[i] ? TRIGGER.off : TRIGGER.on) : b.pressed));
    // a pad shows up on its first press: take that as held, except for a button that can only mean "go"
    const pressed = held.map((h, i) => h && !down[i] && (seen || i === 0 || i === 9));
    const left = stick(pad.axes[0], pad.axes[1]), right = stick(pad.axes[2], pad.axes[3]);
    down = held; seen = true;
    out.pad = pad;
    out.used = pressed.some(Boolean) || Math.hypot(...left) > 0.5 || Math.hypot(...right) > 0.5;
    out.move = [left[0], -left[1]];
    const push = Math.hypot(...right); // squared, so a gentle push aims finely
    out.look = [-right[0] * push * LOOK.yaw, -right[1] * push * LOOK.pitch];
    for (const i in PLAY) if (pressed[i]) out.play.push(PLAY[i]);
    if (pressed[9]) out.menu.push('pause');
    if (pressed[0]) out.menu.push('pick');
    if (pressed[1]) out.menu.push('back');
    const d = menuDir((i) => held[i], left); // held directions repeat, as a held key does
    if (d && (d !== dir || now >= repeatAt)) { out.menu.push(d); repeatAt = now + (d === dir ? 110 : 380); }
    dir = d;
    return out;
  };
}

// Prompts written for the keyboard, in a controller's words. Buttons go by where they are.
const WORDS = [
  [/\(left and right click\)/g, '(right and left trigger)'],
  [/\bLeft-click the\b/g, 'Right trigger at the'], [/\bRight-click the\b/g, 'Left trigger at the'],
  [/\bClick or press R to retry\b/g, 'Bottom button to retry'], [/\bClick to (enter|resume)\b/g, 'Bottom button to $1'],
  [/\bNext chamber · R to replay\b/g, 'Bottom button for the next chamber'], [/\bPress R to replay\b/g, 'Bottom button to replay'],
  [/\(E\)/g, '(left button)'], [/\(E while moving\)/g, '(left button while moving)'], [/\b([Pp]ress|with|with the) E\b/g, '$1 the left button'],
];
export const padWords = (text) => WORDS.reduce((t, [from, to]) => t.replace(from, to), text);

// Moves the highlight through a menu's controls. Left and right work a slider or step along.
export function menuStep(items, current, step) {
  const i = items.indexOf(current), n = items.length;
  if (!n) return null;
  if (current?.type === 'range' && i >= 0 && (step === 'left' || step === 'right')) {
    if (step === 'left') current.stepDown(); else current.stepUp();
    current.dispatchEvent(new Event('input', { bubbles: true }));
    return current;
  }
  if (i < 0) return items[0];
  return items[(i + (step === 'up' || step === 'left' ? n - 1 : 1)) % n];
}
