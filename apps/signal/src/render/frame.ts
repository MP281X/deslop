// What all the shaders know of one picture, and who writes it: the camera, the light of the hour and the fight.
import {Number} from 'effect'

import {MASK_WORDS} from './contacts.ts'
import type {hourOf} from './hour.ts'
import {LOOK} from './materials.ts'
import {MOOD} from './mood.ts'
import {shared} from './words.ts'

import {f32, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {WIND_UNIT} from '#rules/weather.ts'
import {ACTORS} from '#rules/wire.ts'

// Metres from the eye where the picture begins.
const NEAR = 0.18
// The lights nearest to him that reach the picture.
export const LAMPS = 6

export const FRAME = shared('Frame', {
	// Colour of the far air.
	air: 'vec3f',
	// 0 to 1: he is up where the crowns of trees are.
	aloft: 'f32',
	// The last places of soles and blade that press the grass, x y z and how hard.
	brush: ['vec4f', 12],
	// The light in the nearest cage: place and strength, then its turn.
	cage: ['vec4f', 2],
	cloak: 'f32',
	contacts: ['vec4u', MASK_WORDS / 4],
	// Ink that draws back to a wound: x y z, radius.
	ebb: 'vec4f',
	eye: 'vec3f',
	feet: ['vec4f', ACTORS * 2],
	// From him to who he is locked to.
	fight: 'vec2f',
	flameY: 'f32',
	fog: 'f32',
	footCount: 'f32',
	// How hard it blows, 0 to 1.
	gale: 'f32',
	// The way to the next shrine: direction, reach and whether it moves.
	guide: 'vec4f',
	hero: 'vec3f',
	key: 'vec3f',
	// What burns nearest to him: where, and how strong.
	lamps: ['vec4f', LAMPS],
	lightVP: 'mat4x4f',
	// The biome he stands in.
	look: LOOK,
	// What colours the light has, by mood.ts.
	mood: MOOD,
	// 0 under reduced motion.
	moves: 'f32',
	night: 'f32',
	rain: 'f32',
	// Right and up, as long as half the picture is wide and high at one metre.
	reach: ['vec4f', 2],
	// Tear pattern and the radius already restored to colour.
	rim: 'vec2f',
	screen: 'vec2f',
	shade: 'vec3f',
	// The nearest shrine: x z, how far its fire has come, and whether there is one.
	shrine: 'vec4f',
	// The land from above: x of its middle, the height it is measured from, z of its middle, metres to each side.
	soil: 'vec4f',
	// 1 is paint, 0 ink.
	style: 'f32',
	sun: 'vec3f',
	time: 'f32',
	viewProj: 'mat4x4f',
	// How much of the rain still lies, 0 to 1.
	wet: 'f32',
	wind: 'vec2f',
	windBed: 'vec4f',
	// Ink that lies on the ground: middle x z, radius, how far torn.
	zone: 'vec4f'
})
export type Frame = ReturnType<typeof FRAME.open>

export function lightHour(frame: Frame, hour: ReturnType<typeof hourOf>, options: {readonly calm: boolean}) {
	const heat = Math.sin(Math.PI * hour.night) ** 2
	// One set of pigments. Only the incident light, bounce and air change.
	const night = Number.max(0, Number.decrement(hour.night * 2))

	// Warm sunlit gouache key and cool dimensional blue-teal shadows (matching A/B).
	frame.key.set([
		1.22 + 0.1 * heat - 0.62 * night - 0.24 * hour.rain,
		1.13 + 0.02 * heat - 0.48 * night - 0.14 * hour.rain,
		0.95 - 0.14 * heat - 0.18 * night
	])
	frame.shade.set([
		0.35 - 0.03 * heat - 0.22 * night,
		0.53 - 0.12 * heat - 0.24 * night,
		0.71 - 0.08 * heat - 0.25 * night
	])
	frame.air.set([
		0.54 + 0.22 * heat - 0.46 * night,
		0.78 - 0.15 * heat - 0.49 * night,
		0.91 - 0.22 * heat - 0.42 * night
	])
	const [theta, height] = hour.sun
	frame.sun.set([Math.sin(theta) * Math.cos(height), Math.sin(height), Math.cos(theta) * Math.cos(height)])
	frame.fog.set([hour.fog])
	frame.night.set([hour.night])
	frame.rain.set([hour.rain])
	frame.wind.set([WIND_UNIT.x, WIND_UNIT.z])
	frame.moves.set([options.calm ? 0 : 1])
	frame.gale.set([hour.wind])
}

export type Aim = {readonly eye: Vec3; readonly out: Float32Array; readonly pitch: number; readonly yaw: number}

// X east, Y up, Z south: screen right is forward cross up. The sun's map is seen from the other side.
function axesOf(yaw: number, pitch: number, side: number) {
	const a = Math.cos(yaw)
	const b = Math.sin(yaw)
	const c = Math.cos(pitch)
	const d = Math.sin(pitch)
	const ahead: Vec3 = [b * c, d, a * c]
	const up: Vec3 = [-b * d, c, -a * d]
	return {ahead, right: [side * a, 0, -side * b] satisfies Vec3, up}
}

function dot(p: Vec3, q: Vec3) {
	return p[0] * q[0] + p[1] * q[1] + p[2] * q[2]
}

export function projectEye(
	aim: Aim & {readonly aspect: number; readonly fov: number; readonly reach: Float32Array; readonly sink: number}
) {
	const axes = axesOf(aim.yaw, aim.pitch, -1)
	const sx = 1 / (Math.tan(aim.fov * 0.5) * aim.aspect)
	const sy = sx * aim.aspect
	const deep = 14_000 / (14_000 - NEAR)
	forRange(0, 3, j => {
		const r = axes.right[j] ?? 0
		const u = axes.up[j] ?? 0
		const v = axes.ahead[j] ?? 0
		aim.out.set([r * sx, u * sy, v * deep, v], 4 * j)
		aim.reach.set([r / sx], j)
		aim.reach.set([u / sy], 4 + j)
	})
	const depth = dot(axes.ahead, aim.eye)
	aim.out.set([-dot(axes.right, aim.eye) * sx, -dot(axes.up, aim.eye) * sy, -NEAR * deep - deep * depth, -depth], 12)
	if (aim.sink === 0) return
	forRange(0, 4, j => {
		const y = Number.increment(4 * j)
		aim.out.set([f32(aim.out, y) - aim.sink * f32(aim.out, 4 * j + 3)], y)
	})
}

// The sun sees a square, `span` metres to each side of its aim.
export function projectSun(aim: Aim & {readonly span: number}) {
	const axes = axesOf(aim.yaw, aim.pitch, 1)
	const s = 1 / aim.span
	const deep = 1 / 220
	forRange(0, 3, j => {
		aim.out.set([(axes.right[j] ?? 0) * s, (axes.up[j] ?? 0) * s, (axes.ahead[j] ?? 0) * deep, 0], 4 * j)
	})
	aim.out.set([-dot(axes.right, aim.eye) * s, -dot(axes.up, aim.eye) * s, -deep * dot(axes.ahead, aim.eye), 1], 12)
}
