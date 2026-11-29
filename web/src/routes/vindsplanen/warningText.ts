// English wording for the structured warnings from lib/vindsplanen/warnings.ts:
// v41's own messages (vindsplanen-v41.html 1068–1291);
// the numbers are the ones v41 printed (whole cm, or one decimal where it did).
// One entry per WarningCode, so adding a code without wording fails the build.

import type { RuleId } from '../../lib/vindsplanen/rules'
import type { FocusKey } from '../../lib/vindsplanen/warningFocus'
import type { Warning, WarningCode } from '../../lib/vindsplanen/warnings'

type Params = Record<string, number | string>

const nf = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 })
const n = (v: unknown): string => nf.format(Number(v))

const WALL: Record<string, string> = { W: 'west end', N: 'north wall', S: 'south wall' }
/** Where a swinging door is: on the floor below by wall, or in an attic partition wall ('P'). */
export const SWING_DOOR: Record<string, string> = { W: 'west end below', N: 'north wall below', S: 'south wall below', P: 'partition wall' }

const doorList = (walls: unknown, names: Record<string, string>): string =>
  String(walls ?? '')
    .split(',')
    .filter(Boolean)
    .map((w) => names[w] ?? w)
    .join(', ')

const TEXT: Record<WarningCode, (p: Params) => string> = {
  'furn-roof-clash': () => 'Hits the roof slope. Move it toward the middle or make it lower.',
  'furn-outside': () => 'Sticks out behind a knee wall or through a gable.',
  'wall-door-low': (p) => `The door can only be ${n(p.h)} cm high here. Move it toward the middle.`,
  'wall-on-rafter': () => 'Sits on a rafter line. That is fine and often easiest to fix to.',
  'sky-wider-than-bay': (p) => `${n(p.w)} cm is wider than the ${n(p.clear)} cm gap between rafters. A rafter would have to be cut and trimmed.`,
  'sky-reaches-ridge': () => 'Too high up. The window reaches the ridge.',
  'sky-overlap': () => 'Overlaps another roof window. Move one of them.',
  'stairs-outside': () => 'The opening runs past a knee wall or gable.',
  'stairs-steep-rise': (p) => `Each step rises ${n(p.rise)} cm, which is steep. Aim for about 18 cm.`,
  'stairs-too-steep': (p) => `Too steep for everyday use (2 × rise + going = ${n(p.blondel)} cm; 60–65 cm is comfortable). Make the stairs longer.`,
  'stairs-shallow': (p) => `Very shallow steps (2 × rise + going = ${n(p.blondel)} cm). The stairs could be shorter.`,
  'stairs-low-head': (p) => `Low headroom on the stairs: ${n(p.head)} cm at the tightest point. Move them toward the middle of the attic.`,
  'up-walkway-narrow': (p) => `Leaves only ${n(p.free)} cm to walk past in the hallway below (about 80 cm is needed), which would block the way to the existing stairs.`,
  'up-outside-hall': () => 'The stairs run outside the hallway below, through a wall. Move or turn them.',
  'up-over-well': (p) => `The first step reaches ${n(p.reach)} cm over the existing stairwell. Start on solid floor: move the stairs west, or extend the hallway floor ${n(p.need)} cm over the stairwell (Room → Floor below).`,
  'up-low-head': (p) => `Low headroom under the ceiling: ${n(p.head)} cm at the tightest step (aim for 190 or more). Turn toward the middle of the attic sooner.`,
  'up-down-head': (p) => `Someone walking down the existing stairs would have only ${n(p.head)} cm above their head under these stairs.`,
  'up-knee-wall': () => 'The opening in the attic floor reaches behind a knee wall, so that knee wall would need to move or be framed around the stairs.',
  'up-hole-clash': () => 'Its opening overlaps another stair opening. Delete or move the other stairs.',
  'spiral-landing-head': (p) => `Someone on step ${n(p.step)} walks under the top landing with only ${n(p.head)} cm above their head (about 2 m is needed). Turn the spiral further so the landing sits over the lowest steps.`,
  'spiral-shallow': (p) => `The steps are only ${n(p.going)} cm deep along the walking line (about 20 cm or more is needed). Make the spiral wider, turn it further or add steps.`,
  'up-steep-rise': (p) => `Each step is ${n(p.rise)} cm high, which is steep (about 18–20 cm is comfortable). Keep every step the same height.`,
  'up-door-blocked': (p) => {
    const count = Number(p.count)
    const walls = doorList(p.walls, WALL)
    return `The steps stand in front of ${count > 1 ? `${count} doors` : 'a door'} on the floor below (${walls}). Move the stairs or the door.`
  },
  'door-swing-blocked': (p) => {
    const count = Number(p.count)
    return `${count > 1 ? `${count} doors hit` : 'A door hits'} this as ${count > 1 ? 'they open' : 'it opens'} (${doorList(p.walls, SWING_DOOR)}). Move it, or change which way the door opens or which side it is hinged on.`
  },
  'storage-hole-overlap': () => 'The storage room overlaps the stair opening. Make it shorter or slide it along.',
  'storage-low-front': (p) => `Only ${n(p.h)} cm high at the front. Make it shallower so the front wall sits where the roof is higher.`,
  'closet-hole-overlap': () => 'The closet overlaps the stair opening. Make it shallower.',
  'closet-door-low': (p) => `The door can only be ${n(p.h)} cm high this far under the slope. Make the closet shorter so its door end sits where the roof is higher.`,
  'closet-shallow': (p) => `Only ${n(p.depth)} cm deep inside: enough for shelves, not for hanging clothes.`,
}

export function warningText(w: Warning): string {
  const f = TEXT[w.code]
  return f ? f(w.params) : w.code
}

export const WARNING_CODES = Object.keys(TEXT) as WarningCode[]

/** The caption over the 3D view while a warning's place is shown ("Show where"). One per WarningCode. */
const FOCUS_CAPTION: Record<WarningCode, string> = {
  'furn-roof-clash': 'Where it hits the roof',
  'furn-outside': 'The part outside the room',
  'wall-door-low': 'Door height in the wall',
  'wall-on-rafter': 'The rafter it sits on',
  'sky-wider-than-bay': 'Window against the gap between rafters',
  'sky-reaches-ridge': 'Window top to the ridge',
  'sky-overlap': 'The windows that clash',
  'stairs-outside': 'Where the opening runs past',
  'stairs-steep-rise': 'One step: rise and going',
  'stairs-too-steep': 'One step: rise and going',
  'stairs-shallow': 'One step: rise and going',
  'stairs-low-head': 'Tightest headroom on the stairs',
  'up-walkway-narrow': 'Narrowest walk-past in the hallway',
  'up-outside-hall': 'Steps outside the hallway',
  'up-over-well': 'First step over the stairwell',
  'up-low-head': 'Tightest headroom on the stairs',
  'up-down-head': 'Headroom above the old stairs',
  'up-knee-wall': 'Opening behind the knee wall',
  'up-hole-clash': 'Where the openings overlap',
  'spiral-landing-head': 'Headroom under the landing',
  'spiral-shallow': 'One step: going on the walking line',
  'up-steep-rise': 'One step: rise and going',
  'up-door-blocked': 'Steps in front of the door',
  'door-swing-blocked': 'Where the door hits it',
  'storage-hole-overlap': 'Where it overlaps the stair opening',
  'storage-low-front': 'Height at the front',
  'closet-hole-overlap': 'Where it overlaps the stair opening',
  'closet-door-low': 'Door height',
  'closet-shallow': 'Depth inside',
}

const RULE_CAPTION: Partial<Record<RuleId, string>> = {
  'stair-free-height': 'Free height on the stairs',
  'stair-geometry': 'One step: rise and going',
  'escape-window-sill': 'Window sill height',
  'escape-window-size': 'Window frame size',
}

export const focusCaption = (code: FocusKey): string =>
  (FOCUS_CAPTION as Record<string, string>)[code] ?? RULE_CAPTION[code as RuleId] ?? 'Where it applies'
