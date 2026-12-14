// Image-based light and the evening lamps for the Husplanen scene (plan 141).
//
// The sky gradient (materials.ts `skyTexture`) stays the visible background;
// what surfaces *reflect* and are lit by indirectly is three's RoomEnvironment
// (a neutral, softly lit studio box) prefiltered with PMREM, so metal, brass
// and glass have something to mirror and wood and paint read as materials
// rather than flat plastic.

import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { LampSpot } from '../../../lib/husplanen/lamps'
import { atticFloorColour, SUN_STYLE } from './materials'

/** Window lights face into the room, so local +Z points out towards the sky.
 * Use the same unit direction as the sun for both presets and real time. */
export function tuneWindowLight(light: THREE.RectAreaLight, toSun: THREE.Vector3, mood: { int: number; color: string; warmSky?: boolean }) {
  const outward = new THREE.Vector3(0, 0, 1).applyQuaternion(light.quaternion)
  light.color.set(mood.warmSky ? '#ffc58c' : '#e3edf8')
  if (outward.y < 0.001) return 0 // vertical gable window has its own output

  // Keep the diffuse sky at 7 under cloud. In direct sun a shaded slope
  // receives cool skylight, while a sun-facing reveal scatters warmer light.
  const strength = mood.int / SUN_STYLE.midday.int
  const facing = Math.max(0, outward.dot(toSun))
  light.intensity = 7 + strength * (7.2 * facing - 3.2)
  const sky = new THREE.Color(mood.warmSky ? '#edceb0' : '#c6def8')
  const warm = new THREE.Color(mood.color).lerp(new THREE.Color('#fff5e3'), 0.3)
  // At high sun the painted reveal also returns diffuse sky. Keep the
  // low sun warm and leave the direct beam and its shadows alone.
  warm.lerp(light.color, .52 * THREE.MathUtils.smoothstep(strength, .75, 1))
  light.color.lerp(sky.lerp(warm, facing), strength)
  // Area presented to the sun in square metres.
  return light.width * light.height * facing
}

/** Approximate the first diffuse bounce in the walkthrough with the ground
 * half of the existing hemisphere. Photo mode traces its own bounces. */
export function reflectedFloorLight(floor: string, projectedArea: number, mood: { int: number; color: string }) {
  const ground = new THREE.Color('#a08c74')
  const finish = atticFloorColour(floor)
  if (!finish || projectedArea <= 0 || !mood.int) return ground
  // Limit the boost at two square metres of direct exposure, so adding
  // more windows cannot flood the entire attic. Work in linear light.
  const share = Math.min(1, projectedArea / 2) * mood.int / SUN_STYLE.midday.int
  const bounce = new THREE.Color(finish).multiply(new THREE.Color(mood.color))
  return ground.add(bounce.multiplyScalar(3.8 * share))
}

/** A PMREM of three's RoomEnvironment. `dispose()` frees its render target. */
export function roomEnvMap(gl: THREE.WebGLRenderer): { texture: THREE.Texture; dispose(): void } {
  const pmrem = new THREE.PMREMGenerator(gl)
  const room = new RoomEnvironment()
  const rt = pmrem.fromScene(room, 0.04)
  room.dispose()
  pmrem.dispose()
  return { texture: rt.texture, dispose: () => rt.dispose() }
}

/** 2700 K, a warm incandescent/LED bulb. */
export const LAMP_COLOR = '#ffb46b'
/** Point-light intensity (candela) per lamp kind: the room pendants light the room, the small lamps their corner. */
export const LAMP_INTENSITY: Readonly<Record<LampSpot['kind'], number>> = { pendant: 2.4, table: 1.0, floor: 1.6 }

/**
 * Warm point lights (with a small glowing bulb each) at `spots`. In `nice`
 * quality the first lamp — a room pendant, the brightest — casts shadows.
 */
export function buildLamps(spots: readonly LampSpot[], nice: boolean): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group()
  const bulbGeo = new THREE.SphereGeometry(0.035, 16, 12)
  // over 1 in linear light, so the bloom pass picks the bulbs up
  const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(LAMP_COLOR).multiplyScalar(4) })
  const lights: THREE.PointLight[] = []
  spots.forEach((s, i) => {
    const scale = s.fixtureScale ?? 1
    const l = new THREE.PointLight(LAMP_COLOR, LAMP_INTENSITY[s.kind] * scale ** 2, 0, 2)
    l.position.set(...s.at)
    if (nice && i === 0) {
      l.castShadow = true
      l.shadow.mapSize.set(512, 512)
      l.shadow.bias = -0.002
      l.shadow.normalBias = 0.02
      l.shadow.camera.near = 0.05
      l.shadow.camera.far = 12
      l.shadow.camera.layers.enableAll() // cut-away surfaces still cast shadows (see Scene)
    }
    lights.push(l)
    group.add(l)
    const bulb = new THREE.Mesh(bulbGeo, bulbMat)
    bulb.scale.setScalar(scale)
    bulb.position.set(...s.at)
    bulb.userData.overlay = true // not pickable, not a surface
    group.add(bulb)
  })
  return {
    group,
    dispose() {
      lights.forEach((l) => l.dispose())
      bulbGeo.dispose()
      bulbMat.dispose()
    },
  }
}
