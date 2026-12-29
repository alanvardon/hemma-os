// A spring that pulls a value towards where it should be. It keeps its speed when the
// target moves, so something dragged follows along smoothly instead of starting over.

export type Spring = { at: number; speed: number }
export type SpringFeel = { stiffness: number; damping: number }

/** Swings once a little past where it goes, then rests. */
export const SWAY: SpringFeel = { stiffness: 120, damping: 11 }

/** Where the spring is after `seconds`, pulled towards `target`. Small steps keep it steady
 *  also when a frame comes late. */
export function stepSpring(spring: Spring, target: number, seconds: number, feel: SpringFeel = SWAY): Spring {
  let { at, speed } = spring
  const steps = Math.max(1, Math.ceil(seconds / (1 / 240)))
  const dt = Math.min(seconds, 0.1) / steps
  for (let n = 0; n < steps; n++) {
    speed += (feel.stiffness * (target - at) - feel.damping * speed) * dt
    at += speed * dt
  }
  return { at, speed }
}

/** Close enough, and slow enough, that nothing would be seen to move. */
export const atRest = (spring: Spring, target: number, near = 0.01) => Math.abs(spring.at - target) < near && Math.abs(spring.speed) < near * 10
