// World-space shot effects (tracer, impact sparks, surface light). Owned by the tool/FX pass.
// update(snapshot, frame, camera): frame = {events, dt, time}; events arrive exactly once.
export function createShotEffects(scene, camera, opts = {}) {
  return { update() {}, dispose() {} };
}
