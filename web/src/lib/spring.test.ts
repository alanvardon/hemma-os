import { describe, expect, it } from 'vitest'
import { atRest, stepSpring, type Spring } from './spring'

const run = (from: Spring, target: number, seconds: number) => {
  let spring = from
  const seen: number[] = []
  for (let t = 0; t < seconds; t += 1 / 60) { spring = stepSpring(spring, target, 1 / 60); seen.push(spring.at) }
  return { spring, seen }
}

describe('stepSpring', () => {
  it('goes a little past the target, then rests on it', () => {
    const { spring, seen } = run({ at: 0, speed: 0 }, 10, 3)
    expect(Math.max(...seen)).toBeGreaterThan(10)
    expect(Math.max(...seen)).toBeLessThan(13)
    expect(atRest(spring, 10)).toBe(true)
  })

  it('keeps its speed when the target moves', () => {
    const moving = run({ at: 0, speed: 0 }, 10, 0.1).spring
    expect(moving.speed).toBeGreaterThan(0)
    const turned = stepSpring(moving, -10, 1 / 60)
    expect(turned.at).toBeGreaterThan(moving.at)
  })

  it('stays steady when a frame comes very late', () => {
    const late = stepSpring({ at: 0, speed: 0 }, 10, 5)
    expect(Number.isFinite(late.at)).toBe(true)
    expect(Math.abs(late.at)).toBeLessThan(20)
  })

  it('does not move what already rests on its target', () => {
    expect(stepSpring({ at: 4, speed: 0 }, 4, 1 / 60)).toEqual({ at: 4, speed: 0 })
  })
})
