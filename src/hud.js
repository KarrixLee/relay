// chamber: { title, brief, next, objective(snapshot) }. Without one the HUD reads as Spillway.
const SPILLWAY = {
  objective: ({ slots, held, powered }) => powered ? 'Exit powered. Go through the door.'
    : held ? 'Set the cell on the pressure pad.'
    : slots[0] && slots[1] ? 'Carry the cell to the pressure pad.'
    : 'Fire both portals at white panels.',
};
// words(text) rewrites prompts for the device in use (src/pad.js).
export function createHUD(chamber = SPILLWAY, words = (text) => text) {
  const get = id => document.getElementById(id);
  const hud = get('hud'), lamps = hud.querySelectorAll('#aim path');
  const phase = get('phase'), title = get('title'), brief = get('brief');
  const action = get('action'), goal = get('goal'), notice = get('notice');
  const initialBrief = brief.textContent;
  const show = (node, text) => {
    const value = words(text);
    if (node.textContent !== value) node.textContent = value;
  };
  let entered = false;
  return {
    update(snapshot, active, message = '') {
      const { slots, held, powered, won } = snapshot;
      entered ||= active;
      hud.classList.toggle('running', active && !won);
      hud.classList.toggle('entered', entered);
      hud.classList.toggle('done', !!won);
      hud.classList.toggle('failed', !active && !!snapshot.boss?.failed);
      lamps.forEach((lamp, i) => lamp.classList.toggle('on', !!slots[i]));
      const objective = chamber.objective(snapshot);
      show(goal, objective);
      show(notice, active && !won ? message : '');
      if (active && !won) return;
      if (snapshot.boss?.failed) {
        show(phase, 'Chamber failed');
        const collapsed = snapshot.boss.collapsed;
        show(title, collapsed ? 'Buried' : 'Walls destroyed');
        show(brief, collapsed ? 'The core room came down on you. Once the core dies, run for the exit lift: you have ten seconds.' : 'All four launch walls are gone. Draw the beam away from them on your next run.');
        show(action, 'Click or press R to retry');
        return;
      }
      show(phase, won ? 'Chamber complete' : entered ? 'Paused' : 'Transfer test');
      show(title, won ? 'Transfer complete' : chamber.title ?? 'Spillway');
      show(brief, won ? chamber.done ?? 'The cell is in place and the exit is powered.' : entered ? objective : chamber.brief ?? initialBrief);
      show(action, won ? (chamber.next ? 'Next chamber · R to replay' : 'Press R to replay') : entered ? 'Click to resume' : 'Click to enter');
    },
  };
}
