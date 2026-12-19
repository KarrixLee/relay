// Player settings: saved in localStorage, edited in a panel opened from the title / pause screen.
// loadSettings() → plain object; createSettingsPanel(settings, { onChange(key, settings) }) → { open, close, dismiss, isOpen }.
// Keys marked `reload` are read once while the chamber is built, so changing one reloads the page.

const KEY = 'relay.settings';
export const DEFAULTS = { sensitivity: 1, padSensitivity: 1, vibration: true, invertY: false, fov: 70, preset: 'high', scale: 1.5, shadows: true, lowEffects: false, reduceMotion: false, showFps: false };
export const PRESETS = {
  low: { scale: 0.75, shadows: false, lowEffects: true },
  medium: { scale: 1, shadows: true, lowEffects: false },
  high: { scale: 1.5, shadows: true, lowEffects: false },
};
const RELOAD = new Set(['lowEffects', 'reduceMotion']);

export function loadSettings(storage = globalThis.localStorage) {
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(KEY) ?? '{}') ?? {}; } catch { /* corrupt entry: defaults */ }
  const s = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) if (typeof saved[k] === typeof DEFAULTS[k]) s[k] = saved[k];
  return s;
}
export function saveSettings(s, storage = globalThis.localStorage) {
  try { storage?.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: not persisted */ }
}
// Apply a change; returns the keys that changed (a preset changes several).
export function applySetting(s, key, value) {
  const next = key === 'preset' ? { preset: value, ...PRESETS[value] } : { [key]: value };
  if (['scale', 'shadows', 'lowEffects'].includes(key)) next.preset = 'custom';
  const changed = Object.keys(next).filter((k) => s[k] !== next[k]);
  Object.assign(s, next);
  return changed;
}
export const needsReload = (changed) => changed.some((k) => RELOAD.has(k));

// "Reduce flashing & shake" makes every module that asks the browser for prefers-reduced-motion see it.
export function installReducedMotion(s) {
  if (!s.reduceMotion || typeof matchMedia !== 'function') return;
  const real = matchMedia.bind(globalThis);
  globalThis.matchMedia = (q) => /prefers-reduced-motion:\s*reduce/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : real(q);
}

const CSS = `
#settings{position:fixed;inset:0;z-index:25;display:none;align-items:center;justify-content:center;background:#020a0ecc;pointer-events:auto;font:15px/1.4 Arial,Helvetica,sans-serif;color:#f5fbff}
#settings.on{display:flex}
#settings .panel{width:min(560px,92vw);max-height:88vh;overflow:auto;background:#07151bf2;border:1px solid #ffffff26;border-top:2px solid var(--teal,#71f5e0);padding:26px 30px 22px}
#settings h2{margin:0 0 4px;font-size:28px;font-weight:500;letter-spacing:-.03em}
#settings .label{margin-bottom:18px}
#settings h3{margin:20px 0 8px;font:600 11px ui-monospace,Consolas,monospace;letter-spacing:.16em;text-transform:uppercase;color:#8fdbe6}
#settings .row{display:grid;grid-template-columns:1fr 210px;align-items:center;gap:14px;padding:7px 0;border-bottom:1px solid #ffffff12}
#settings .row small{display:block;color:#9fb4ba;font-size:12px}
#settings .ctl{display:flex;align-items:center;gap:10px;justify-content:flex-end}
#settings output{font:600 12px ui-monospace,Consolas,monospace;min-width:44px;text-align:right;color:#fff}
#settings input[type=range]{width:150px;accent-color:#71f5e0}
#settings input[type=checkbox]{width:18px;height:18px;accent-color:#71f5e0}
#settings .seg{display:flex;border:1px solid #ffffff38}
#settings .seg button{flex:1;background:none;border:0;color:#cfe3e6;font:600 11px ui-monospace,Consolas,monospace;letter-spacing:.1em;text-transform:uppercase;padding:7px 9px;cursor:pointer}
#settings .seg button[aria-pressed=true]{background:#71f5e0;color:#0b2227}
#settings .foot{display:flex;justify-content:space-between;align-items:center;margin-top:20px;gap:12px}
#settings .note{font-size:12px;color:#ffcf8a;min-height:1em}
#settings .done{background:#71f5e0;color:#0b2227;border:0;font:600 12px ui-monospace,Consolas,monospace;letter-spacing:.14em;text-transform:uppercase;padding:11px 18px;cursor:pointer}
#settingsOpen{background:none;border:0;padding:0 0 3px;color:#e2f5ffb0;border-bottom:1px solid #ffffff40;font:inherit;letter-spacing:inherit;text-transform:inherit;cursor:pointer}
#settingsOpen:hover{color:#fff;border-color:currentColor}
#fps{position:fixed;right:12px;bottom:10px;z-index:11;font:600 11px ui-monospace,Consolas,monospace;letter-spacing:.08em;color:#bff7ee;background:#020a0eb0;padding:4px 7px;pointer-events:none;display:none;white-space:pre}
`;

const ROWS = [
  ['Controls'],
  ['sensitivity', 'Look sensitivity', 'How fast the camera turns with the mouse', { min: 0.2, max: 3, step: 0.05, fmt: (v) => `${v.toFixed(2)}×` }],
  ['padSensitivity', 'Controller look speed', 'How fast the right stick turns you', { min: 0.3, max: 2.5, step: 0.05, fmt: (v) => `${v.toFixed(2)}×` }],
  ['vibration', 'Controller vibration'],
  ['invertY', 'Invert look up / down'],
  ['fov', 'Field of view', null, { min: 60, max: 100, step: 1, fmt: (v) => `${v}°` }],
  ['Graphics'],
  ['preset', 'Preset', 'Sets the three options below', { choices: ['low', 'medium', 'high'] }],
  ['scale', 'Render scale', 'Lower is faster; capped by your screen', { min: 0.5, max: 2, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` }],
  ['shadows', 'Shadows'],
  ['lowEffects', 'Low-detail effects', 'Lighter paint, beams and screen effects · reloads'],
  ['Comfort'],
  ['reduceMotion', 'Reduce flashing & shake', 'Calm lights and hit effects · reloads'],
  ['showFps', 'Show FPS counter'],
];

export function createSettingsPanel(settings, { onChange = () => {}, mount = document.body } = {}) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const root = document.createElement('div');
  root.id = 'settings';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Settings');
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.innerHTML = '<div class="label">Relay · Settings</div><h2>Settings</h2>';
  const inputs = {};
  let reloadPending = false;
  const note = document.createElement('div');
  note.className = 'note';

  for (const [key, title, hint, opt = {}] of ROWS) {
    if (!title) { const h = document.createElement('h3'); h.textContent = key; panel.appendChild(h); continue; }
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<div>${title}${hint ? `<small>${hint}</small>` : ''}</div><div class="ctl"></div>`;
    const ctl = row.querySelector('.ctl');
    if (opt.choices) {
      const seg = document.createElement('div');
      seg.className = 'seg';
      for (const c of opt.choices) {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = c; b.dataset.value = c;
        b.addEventListener('click', () => change(key, c));
        seg.appendChild(b);
      }
      ctl.appendChild(seg);
      inputs[key] = { sync: () => seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === settings[key]))) };
    } else if (typeof DEFAULTS[key] === 'boolean') {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.addEventListener('change', () => change(key, box.checked));
      ctl.appendChild(box);
      inputs[key] = { sync: () => { box.checked = settings[key]; } };
    } else {
      const range = document.createElement('input'), out = document.createElement('output');
      Object.assign(range, { type: 'range', min: opt.min, max: opt.max, step: opt.step });
      range.addEventListener('input', () => change(key, Number(range.value)));
      ctl.append(range, out);
      inputs[key] = { sync: () => { range.value = settings[key]; out.textContent = opt.fmt(settings[key]); } };
    }
    panel.appendChild(row);
  }
  const foot = document.createElement('div');
  foot.className = 'foot';
  const reset = document.createElement('button'), done = document.createElement('button');
  reset.type = done.type = 'button';
  reset.className = 'done'; reset.style.background = 'none'; reset.style.color = '#cfe3e6'; reset.style.border = '1px solid #ffffff38';
  reset.textContent = 'Defaults'; done.className = 'done'; done.textContent = 'Done';
  foot.append(note, reset, done);
  panel.appendChild(foot);
  root.appendChild(panel);
  mount.appendChild(root);

  const syncAll = () => { for (const k in inputs) inputs[k].sync(); };
  function change(key, value) {
    const changed = applySetting(settings, key, value);
    if (!changed.length) return;
    saveSettings(settings);
    if (needsReload(changed)) { reloadPending = true; note.textContent = 'Reloads the chamber when you press Done.'; }
    syncAll();
    for (const k of changed) onChange(k, settings);
  }
  reset.addEventListener('click', () => { for (const k of Object.keys(DEFAULTS)) change(k, DEFAULTS[k]); });
  done.addEventListener('click', () => (reloadPending ? location.reload() : close()));
  root.addEventListener('mousedown', (e) => { e.stopPropagation(); if (e.target === root) done.click(); });
  root.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.code === 'Escape') done.click(); });
  function open() { syncAll(); root.classList.add('on'); }
  function close() { root.classList.remove('on'); }
  return { open, close, dismiss: () => done.click(), isOpen: () => root.classList.contains('on') };
}

// Frames per second and draw calls, updated twice a second.
export function createFpsMeter(renderer) {
  const el = document.createElement('div');
  el.id = 'fps';
  document.body.appendChild(el);
  let frames = 0, since = 0, calls = 0, tris = 0, on = false;
  return {
    set(show) { on = show; el.style.display = show ? 'block' : 'none'; },
    // call once per frame after everything has rendered (renderer.info.autoReset must be false)
    tick(now) {
      if (!on) return;
      frames++;
      calls = Math.max(calls, renderer.info.render.calls); tris = Math.max(tris, renderer.info.render.triangles);
      if (now - since >= 500) {
        el.textContent = `${Math.round((frames * 1000) / (now - since || 1))} FPS\n${calls} draws · ${(tris / 1000).toFixed(0)}k tris`;
        frames = 0; since = now; calls = tris = 0;
      }
    },
  };
}
