export function createHUD() {
  const get = id => document.getElementById(id);
  const hud = get('hud'), lamps = hud.querySelectorAll('#aim i');
  const phase = get('phase'), title = get('title'), brief = get('brief');
  const action = get('action'), goal = get('goal'), notice = get('notice');
  const initialBrief = brief.textContent;
  const show = (node, value) => {
    if (node.textContent !== value) node.textContent = value;
  };
  let entered = false;
  return {
    update(snapshot, active, message = '') {
      const { slots, held, powered, won } = snapshot;
      entered ||= active;
      hud.classList.toggle('running', active && !won);
      hud.classList.toggle('done', !!won);
      lamps.forEach((lamp, i) => lamp.classList.toggle('on', !!slots[i]));
      const objective = powered ? 'Exit powered. Go through the door.'
        : held ? 'Set the cell on the pressure pad.'
        : slots[0] && slots[1] ? 'Carry the cell to the pressure pad.'
        : 'Fire both portals at white panels.';
      show(goal, objective);
      show(notice, active && !won ? message : '');
      if (active && !won) return;
      show(phase, won ? 'Chamber complete' : entered ? 'Paused' : 'Transfer test');
      show(title, won ? 'Transfer complete' : 'Spillway');
      show(brief, won ? 'The cell is in place and the exit is powered.' : entered ? objective : initialBrief);
      show(action, won ? 'Press R to replay' : entered ? 'Click to resume' : 'Click to enter');
    },
  };
}
