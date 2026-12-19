// The credits, inside the game: reads CREDITS.md (the file that ships) and shows it in a panel.
// Links are shown as text: nothing here opens a tab or leaves the game.
const CSS = `
#creditsPanel{position:fixed;inset:0;z-index:25;display:none;align-items:center;justify-content:center;background:#020a0ecc;font:15px/1.55 Arial,Helvetica,sans-serif;color:#dfeaed}
#creditsPanel.on{display:flex}
#creditsPanel .panel{display:flex;flex-direction:column;width:min(820px,92vw);max-height:88vh;background:#07151bf7;border:1px solid #ffffff26;border-top:2px solid var(--teal,#71f5e0);padding:26px 0 20px}
#creditsPanel .text{overflow:auto;padding:0 34px;outline:none;user-select:text;overflow-wrap:anywhere;scrollbar-color:#71f5e066 transparent}
#creditsPanel h2{margin:0 0 14px;font-size:30px;font-weight:500;letter-spacing:-.03em;color:#fff}
#creditsPanel h3{margin:30px 0 8px;font:600 12px ui-monospace,Consolas,monospace;letter-spacing:.16em;text-transform:uppercase;color:#71f5e0}
#creditsPanel p{margin:0 0 10px;font-size:15px;max-width:none;color:inherit}
#creditsPanel li{margin:0 0 9px;font-size:13px;color:#b4c6cb}
#creditsPanel ul{margin:0;padding-left:18px}
#creditsPanel pre{white-space:pre-wrap;font:12px/1.5 ui-monospace,Consolas,monospace;color:#9fb4ba}
#creditsPanel .foot{display:flex;justify-content:flex-end;padding:16px 34px 0}
#creditsPanel .done{background:#71f5e0;color:#0b2227;border:0;font:600 12px ui-monospace,Consolas,monospace;letter-spacing:.14em;text-transform:uppercase;padding:11px 18px;cursor:pointer}
`;

// The small part of Markdown that CREDITS.md uses → [tag, text] blocks, list items and fences kept whole.
export function creditBlocks(markdown) {
  const out = [];
  let fence = null;
  for (const line of markdown.split('\n')) {
    if (line.startsWith('```')) { if (fence) { out.push(['pre', fence.join('\n')]); fence = null; } else fence = []; continue; }
    if (fence) { fence.push(line); continue; }
    const m = line.match(/^(##|#|-) (.*)$/);
    if (m) out.push([{ '#': 'h2', '##': 'h3', '-': 'li' }[m[1]], m[2]]);
    else if (line.trim()) out.push(['p', line.trim()]);
  }
  return out;
}

export function createCredits({ url = 'CREDITS.md', mount = document.body } = {}) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  const root = document.createElement('div');
  root.id = 'creditsPanel';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Credits');
  root.innerHTML = '<div class="panel"><div class="text" tabindex="0"><p>Loading the credits…</p></div><div class="foot"><button type="button" class="done">Done</button></div></div>';
  mount.appendChild(root);
  const text = root.querySelector('.text'), done = root.querySelector('.done');
  let filled = false;
  async function fill() {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`credits: ${r.status}`);
    const nodes = [];
    for (const [tag, value] of creditBlocks(await r.text())) {
      const el = document.createElement(tag);
      el.textContent = value;
      if (tag !== 'li') nodes.push(el);
      else { if (nodes.at(-1)?.tagName !== 'UL') nodes.push(document.createElement('ul')); nodes.at(-1).append(el); }
    }
    text.replaceChildren(...nodes);
    filled = true;
  }
  const close = () => root.classList.remove('on');
  done.addEventListener('click', close);
  root.addEventListener('mousedown', (e) => { e.stopPropagation(); if (e.target === root) close(); });
  return {
    open() {
      root.classList.add('on');
      text.scrollTop = 0;
      done.focus({ preventScroll: true });
      if (!filled) fill().catch(() => { text.innerHTML = '<p>The credits could not be loaded. They are also in CREDITS.md, beside the game.</p>'; });
    },
    scroll: (px) => text.scrollBy(0, px),
    dismiss: close,
    isOpen: () => root.classList.contains('on'),
  };
}
