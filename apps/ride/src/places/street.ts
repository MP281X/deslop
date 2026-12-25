// A square at the edge of the red roofs: a painted wall and a street to the north, houses with somebody home, and the open land to the west.
import {Array, Function, Number, Predicate, Schema, Tuple} from 'effect'

import type {PlaceSpec} from './place.ts'
import {Town} from './town.ts'

import {forRange, lerp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const RED: Vec3 = [1, 0.33, 0.13]
const BLACK: Vec3 = [0.2, 0.18, 0.24]
const ORANGE: Vec3 = [1, 0.36, 0.14]
const WOOD: Vec3 = [0.8, 0.62, 0.46]
const BONE: Vec3 = [1, 0.96, 0.88]
const WARM: Vec3 = [1, 0.72, 0.36]
const PANE: Vec3 = [0.26, 0.24, 0.36]
const BARK: Vec3 = [0.42, 0.34, 0.38]
const STONE: Vec3 = [0.88, 0.8, 0.78]
const LAMPLIGHT: Vec3 = [1, 0.7, 0.35]
const LANTERN: Vec3 = [1, 0.6, 0.28]
const PITCH = 0.55
// Where the street leaves the square, and how far it runs.
const EDGE = -4.6
const GATE = -15.5
const END = -73
const QUARTER = Math.PI / 2

// Flags or lanterns: what a line across carries.
const Banner = Schema.Literals(['flags', 'lanterns'])

type HouseOptions = {
	readonly door?: number
	readonly h: number
	readonly long: number
	readonly shop?: number
	readonly wide: number
}

function poster(
	t: Town,
	at: Vec3,
	how: {readonly area: readonly [number, number]; readonly size: number; readonly tilt: number}
) {
	t.pile('post').box(at[0], at[1], at[2], how.size, how.size, 0.02, {
		air: true,
		area: how.area,
		bevel: 0.004,
		fit: 1,
		rz: how.tilt
	})
}

function crate(t: Town, x: number, z: number, k = 1, turn = 0.2) {
	t.pile('plain')
		.box(x, 0.26 * k, z, 0.6 * k, 0.52 * k, 0.5 * k, {bevel: 0.012, ry: turn, tint: [0.92, 0.76, 0.58]})
		.box(x + 0.02, 0.68 * k, z - 0.03, 0.42 * k, 0.32 * k, 0.4 * k, {bevel: 0.012, ry: -turn, tint: [0.96, 0.82, 0.64]})
}

function pot(t: Town, x: number, z: number, h = 0.45, y = 0) {
	t.pile('plain').tube(
		[
			[x, y, z],
			[x, y + h * 0.7, z],
			[x, y + h, z]
		],
		u => 0.13 + u * 0.05,
		{n: 9, tint: [0.95, 0.42, 0.24]}
	)
	t.tuft([x, y + h * 0.8, z], {d: 0.14, n: 60, tall: 0.9, w: 0.14})
}

// A line across, with flags or lanterns on it.
function line(t: Town, a: Vec3, b: Vec3, sag: number, what: typeof Banner.Type, n = 14) {
	function at(q: number) {
		return [lerp(a[0], b[0], q), lerp(a[1], b[1], q) - sag * 4 * q * (1 - q), lerp(a[2], b[2], q)] satisfies Vec3
	}
	t.hanging([0, 0, 0, 4], 'metal', pile => {
		pile.tube(
			Array.makeBy(21, i => at(i / 20)),
			0.018,
			{line: false, n: 5}
		)
	})
	const turn = Math.atan2(a[2] - b[2], b[0] - a[0])
	forRange(1, n, 1, i => {
		const p = at(i / n)
		if (what === 'flags') {
			t.stand(p, turn, () => {
				t.hanging([...p, Number.increment((i % 32) / 32)], 'cloth', pile => {
					pile.box(0, -0.23, 0, 0.34, 0.44, 0.012, {air: true, bevel: 0.003, thin: true, uv: [i * 0.5 + 0.1, 0]})
				})
			})
			return
		}
		if (i % 3 !== 1) return
		t.stand(p, turn, () => {
			const hang = Tuple.make(...p, 2 + (i % 32) / 32)
			t.hanging(hang, 'glow', pile => {
				pile.ball(0, -0.34, 0, 0.21, {sq: 1.15, tint: [1, 0.46, 0.2]})
			})
			t.hanging(hang, 'plain', pile => {
				pile
					.tube(
						[
							[0, 0, 0],
							[0, -0.1, 0]
						],
						0.012,
						{line: false, tint: BLACK}
					)
					.tube(
						[
							[0, -0.07, 0],
							[0, -0.13, 0]
						],
						0.1,
						{tint: BLACK}
					)
					.tube(
						[
							[0, -0.55, 0],
							[0, -0.6, 0]
						],
						0.09,
						{tint: BLACK}
					)
			})
			if (i % 6 === 1) t.lamp(0, -0.6, 0, LANTERN)
		})
	})
}

function pole(t: Town, x: number, z: number, h: number) {
	t.pile('plain').tube(
		[
			[x, 0, z],
			[x, h, z]
		],
		0.075,
		{tint: BLACK}
	)
}

function streetLamp(t: Town, x: number, z: number, way: number) {
	t.pile('plain').tube(
		[
			[x, 0, z],
			[x, 3.6, z],
			[x + 0.2 * way, 3.95, z],
			[x + 0.8 * way, 4, z]
		],
		0.05,
		{tint: BLACK}
	)
	t.pile('glow').box(x + 0.9 * way, 3.9, z, 0.4, 0.14, 0.26, {air: true, bevel: 0.03, tint: [1, 0.85, 0.5]})
	t.lamp(x + 0.9 * way, 3.6, z, LAMPLIGHT)
}

function roof(t: Town, o: HouseOptions) {
	const middle = o.wide / 2
	const slope = (middle + 1.1) / Math.cos(PITCH)
	const y = o.h + Math.tan(PITCH) * (o.wide / 4 + 0.5)
	const peak = Math.tan(PITCH) * middle
	for (const q of [-1, 1]) {
		const x = middle + q * (o.wide / 4 + 0.55)
		t.pile('wall').box(x, y, 0, slope, 0.26, o.long + 1.8, {bevel: 0.06, rz: -q * PITCH, tint: RED})
		forRange(0, Number.increment(o.long), 1.1, i => {
			t.pile('wall').box(x, y + 0.17, i - o.long / 2 - 0.5, slope, 0.1, 0.14, {
				air: true,
				bevel: 0.02,
				rz: -q * PITCH,
				tint: [0.92, 0.26, 0.1]
			})
		})
	}
	t.pile('plain').box(middle, o.h + Math.tan(PITCH) * (middle + 1.05) + 0.12, 0, 0.7, 0.4, o.long + 2.2, {
		bevel: 0.08,
		tint: BLACK
	})
	for (const step of [
		[0.35, 0.8],
		[0.62, 0.5],
		[0.9, 0.2]
	] as const) {
		t.pile('wall').box(middle, o.h + (peak * step[0]) / 2, 0, o.wide * step[1], peak * step[0], o.long - 0.1, {
			bare: true,
			bevel: 0.03,
			tint: BONE
		})
	}
}

// Bone walls, a red roof, somebody home. Its door looks to the left, at x = 0.
function house(t: Town, o: HouseOptions) {
	const door = o.long * (o.door ?? -0.28)
	t.pile('wall').box(o.wide / 2, o.h / 2, 0, o.wide, o.h, o.long, {bevel: 0.1, tint: BONE})
	t.pile('tile').box(-0.02, 0.5, 0, 0.16, 1, o.long + 0.1, {bevel: 0.03})
	t.pile('plain').box(o.wide / 2, o.h * 0.62, 0, o.wide + 0.2, 0.22, o.long + 0.2, {
		air: true,
		bevel: 0.04,
		tint: BLACK
	})
	roof(t, o)
	t.pile('metal').box(-0.05, 1.15, door, 0.1, 2.3, 1.35, {bevel: 0.02})
	t.pile('glow').box(-0.12, 2.62, door, 0.06, 0.34, 1.5, {air: true, bevel: 0.02, tint: [1, 0.42, 0.26]})
	forRange(0, Math.floor(o.h / 2.6), 1, k => {
		for (const q of [-0.3, 0.02, 0.33]) {
			const z = o.long * q
			if (k > 0 || Math.abs(z - door) >= 1.5) {
				const lit = t.r() < 0.4
				const y = 1.7 + k * 2.5
				t.pile(lit ? 'glow' : 'plain').box(-0.03, y, z, 0.08, 1.15, 1, {
					air: true,
					bevel: 0.01,
					tint: lit ? WARM : PANE
				})
				t.pile('wall').box(-0.2, y - 0.68, z, 0.45, 0.12, 1.35, {air: true, bevel: 0.03, tint: BONE})
				t.pile('plain')
					.box(-0.09, y, z, 0.05, 1.15, 0.05, {air: true, bare: true, tint: BLACK})
					.box(-0.09, y, z - 0.7, 0.05, 1.2, 0.34, {air: true, bevel: 0.01, tint: ORANGE})
				if (t.r() < 0.5) t.vine(-0.3, y - 0.6, z + t.r(-0.4, 0.4), t.r(0.3, 0.9))
			}
		}
	})
	if (Predicate.isNotUndefined(o.shop)) {
		const z = o.long * o.shop
		t.pile('cloth').box(-0.72, 2.72, z, 1.45, 0.05, 2.9, {air: true, bevel: 0.01, rz: 0.42})
		t.veil([-0.72, 2.6, z], [0.75, 0.45, 1.5])
		forRange(0, 10, 1, i => {
			t.pile('cloth').box(-1.38, 2.3, z - 1.3 + i * 0.29, 0.03, 0.26, 0.25, {air: true, bevel: 0.005})
		})
		t.pile('plain')
			.box(-0.32, 0.95, z, 0.6, 0.09, 2.2, {bevel: 0.015, tint: WOOD})
			.box(-0.2, 0.5, z, 0.3, 0.9, 2, {bevel: 0.015, tint: [0.92, 0.72, 0.56]})
		forRange(0, 6, 1, i => {
			t.pile('plain').ball(-0.36, 1.1, z - 0.85 + i * 0.32, 0.095, {n: 8, tint: i % 2 === 0 ? BONE : ORANGE})
			t.pile('glow').box(-0.08, 1.75 + (i % 2) * 0.1, z - 0.85 + i * 0.34, 0.03, 0.34, 0.22, {
				air: true,
				bevel: 0.005,
				tint: [1, 0.9, 0.72]
			})
		})
	}
	const pipe = o.long * 0.38
	t.pile('metal')
		.box(-0.25, o.h * 0.8, o.long * 0.4, 0.45, 0.6, 0.85, {air: true, bevel: 0.03})
		.tube(
			[
				[-0.12, 0, o.long * 0.48],
				[-0.12, o.h - 0.1, o.long * 0.48]
			],
			0.065
		)
		.tube(
			[
				[-0.1, o.h * 0.8 - 0.3, pipe],
				[-0.1, 2.9, pipe],
				[-0.1, 2.9, o.long * 0.1]
			],
			0.035
		)
		.box(-0.45, o.h * 0.72 + 0.85, o.long * 0.18, 0.9, 0.06, 0.06, {air: true})
	t.pile('glow').box(-0.55, o.h * 0.72, o.long * 0.18, 0.7, 1.5, 0.12, {air: true, bevel: 0.02, tint: [1, 0.82, 0.5]})
	t.veil([-0.55, o.h * 0.72, o.long * 0.18], [0.35, 0.75, 0.06])
	t.stand([-0.07, 0, o.long * 0.24], -QUARTER, () => {
		poster(t, [0, 1.75, 0], {area: [0.5, 0.5], size: 0.85, tilt: 0.04})
		poster(t, [-0.95, 1.68, 0], {area: [0, 0], size: 0.8, tilt: -0.05})
	})
	t.tuft([-0.12, 0, 0], {d: o.long / 2, n: o.long * 60, tall: 0.8, w: 0.1})
}

// The wall with the mask on it, and all that leans on it.
function maskWall(t: Town) {
	t.pile('mural').box(-2.5, 3.3, -5.6, 6.8, 6.6, 0.9, {bevel: 0.08, fit: 1})
	t.pile('wall')
		.box(-2.6, 6.95, -5.5, 7.6, 0.6, 1.5, {bevel: 0.09})
		.box(1.25, 3.4, -5.7, 0.55, 7.6, 1.3, {bevel: 0.08})
		.box(-6.1, 3.3, -5.7, 0.5, 6.8, 1.2, {bevel: 0.08})
	forRange(0, 5, 1, i => {
		t.pile('wall').box(-5.4 + i * 1.5, 6.45, -5, 0.24, 0.5, 0.8)
	})
	t.pile('tile').box(-2.3, 0.35, -5.05, 7, 0.7, 0.2)
	poster(t, [-5.1, 1.75, -5.12], {area: [0, 0.5], size: 0.95, tilt: 0.04})
	poster(t, [-4.05, 1.65, -5.12], {area: [0.5, 0.5], size: 0.9, tilt: -0.05})
	poster(t, [-3, 1.8, -5.12], {area: [0, 0], size: 0.95, tilt: 0.02})
	poster(t, [-0.4, 1.7, -5.12], {area: [0.5, 0], size: 0.9, tilt: -0.03})
	const wood = t.pile('plain')
	for (const z of [-4.62, -4.42, -4.22]) wood.box(-3.05, 0.5, z, 2.1, 0.06, 0.17, {bevel: 0.012, tint: WOOD})
	for (const x of [-3.9, -2.2]) wood.box(x, 0.24, -4.42, 0.08, 0.48, 0.5, {bevel: 0.012, tint: BLACK})
	wood
		.box(-0.92, 0.2, -4.35, 0.72, 0.4, 0.5, {bevel: 0.014, ry: 0.1, tint: WOOD})
		.box(-0.82, 0.6, -4.4, 0.66, 0.36, 0.46, {bevel: 0.014, ry: -0.14, tint: [0.92, 0.74, 0.52]})
	forRange(0, 9, 1, i => {
		wood.ball(-1.04 + (i % 3) * 0.2, 0.82 + (i > 5 ? 0.09 : 0), -4.54 + (Math.floor(i / 3) % 2) * 0.2, 0.095, {
			n: 9,
			tint: [1, 0.45, 0.12]
		})
	})
	t.pile('metal')
		.box(0.35, 5, -4.95, 0.95, 0.66, 0.42, {bevel: 0.03})
		.tube(
			[
				[0.7, 4.7, -5],
				[0.72, 4.1, -5],
				[0.55, 3.9, -5],
				[0.55, 0, -5]
			],
			0.035
		)
	forRange(0, 13, 1, i => {
		t.vine(-5.6 + i * 0.5, 7.25, -4.74, t.r(0.3, 1.5) * (Number.between(i, {maximum: 8, minimum: 3}) ? 0.45 : 1.1))
	})
	t.tuft([-2.6, 0, -4.85], {d: 0.12, n: 800, tall: 0.9, w: 3.2})
}

// A wall to lean on, piers, gaps where it broke; under it the great wall that holds the town. The land is to the left.
function edge(t: Town, long: number, gaps: readonly number[]) {
	t.pile('wall', 'under').box(-1, -8.2, -long / 2, 1.4, 16, long, {bevel: 0.3, tint: BONE})
	forRange(0, long, 9, z => {
		t.pile('wall', 'under').box(-1.8, -9, Number.decrement(-z), 1.4, 15, 1.6, {bevel: 0.2, tint: BONE})
	})
	const w = t.pile('wall')
	const n = Math.floor(long / 5.2)
	const step = long / n
	forRange(0, n, 1, i => {
		const z = -i * step
		const middle = z - step / 2
		w.box(-0.55, 0.72, z, 0.72, 1.44, 0.72, {bevel: 0.07, tint: BONE})
		if (Array.contains(gaps, i)) {
			w.box(-0.6, 0.16, z - 1.6, 0.5, 0.34, 1.3, {bevel: 0.06, ry: 0.3, tint: BONE})
			return
		}
		w.box(-0.6, 0.42, middle, 0.42, 0.84, step - 0.7, {bevel: 0.06, tint: BONE}).box(
			-0.6,
			0.92,
			middle,
			0.6,
			0.16,
			step - 0.6,
			{bevel: 0.04, tint: BONE}
		)
		if (i % 3 === 1) pot(t, -0.6, z - 1.2, 0.4, 1)
		t.tuft([-0.2, 0, middle], {d: 2.3, n: 170, tall: 0.8, w: 0.12})
	})
	w.box(-0.55, 0.72, -long, 0.72, 1.44, 0.72, {bevel: 0.07, tint: BONE})
}

function orangeTree(t: Town, x: number, z: number) {
	t.stand([x, 0, z], 0, () => {
		t.pile('wall').box(0, 0.32, 0, 2, 0.64, 2.3, {bevel: 0.06, tint: BONE})
		t.pile('wall')
			.tube(
				[
					[0, 0.4, 0],
					[-0.15, 1.5, 0.05],
					[0.25, 2.6, 0.1],
					[0, 3.6, 0.3],
					[0.4, 4.6, 0.4]
				],
				u => 0.23 * (1 - u * 0.7),
				{tint: BARK}
			)
			.tube(
				[
					[0.15, 2.4, 0],
					[1, 3.3, 0.2],
					[1.5, 4.2, 0.4]
				],
				u => 0.12 * (1 - u * 0.6),
				{tint: BARK}
			)
			.tube(
				[
					[0, 3, 0.1],
					[-1, 3.9, 0.4],
					[-1.4, 4.6, 0.5]
				],
				u => 0.11 * (1 - u * 0.6),
				{tint: BARK}
			)
		t.tuft([0, 0.62, 0], {d: 1.05, n: 1500, tall: 1.1, w: 0.95})
	})
	for (const crown of [
		[0.35, 5.3, 0.4, 1.35],
		[1.5, 4.6, 0.5, 1],
		[-1.3, 4.9, 0.5, 1.05],
		[-0.4, 6.1, 0.3, 1.05],
		[1, 5.9, 0.2, 0.9],
		[-0.1, 4.6, 1, 0.8],
		[0.4, 4.7, -0.7, 0.8]
	] as const) {
		t.crown([x + crown[0], crown[1], z + crown[2], crown[3]])
	}
	t.heap([Number.increment(x), z + 3, 4.6, 5, 700])
}

function youngTree(t: Town, x: number, z: number, k: number) {
	t.pile('wall').tube(
		[
			[x, 0, z],
			[x + 0.1, 1.3, z],
			[x - 0.1, 2.6, z],
			[x + 0.1, 3.8, z]
		],
		u => 0.17 * (1 - u * 0.7),
		{tint: BARK}
	)
	for (const crown of [
		[0, 4.3, 0, 1.1],
		[0.8, 3.7, 0.3, 0.8],
		[-0.8, 3.9, -0.2, 0.85],
		[0.1, 5, 0, 0.75]
	] as const) {
		t.crown([x + crown[0] * k, crown[1] * k + 0.7, z + crown[2], crown[3] * k])
	}
	t.tuft([x, 0, z], {d: 0.5, n: 260, tall: 0.9, w: 0.5})
}

function bicycle(t: Town, x: number, z: number, yaw: number) {
	t.stand([x, 0, z], yaw, () => {
		const p = t.pile('plain')
		function bar(a: Vec3, b: Vec3, size: number, tint: Vec3) {
			p.tube([a, b], size, {n: 6, tint})
		}
		for (const at of [-0.55, 0.55]) {
			p.tube(
				Array.makeBy(23, i => {
					const a = (i / 22) * Math.PI * 2
					return Tuple.make(at + Math.cos(a) * 0.35, 0.36 + Math.sin(a) * 0.35, Math.cos(a) * 0.06)
				}),
				0.025,
				{n: 5, tint: BLACK}
			)
			forRange(0, 6, 1, i => {
				const a = (i / 6) * Math.PI
				const u = Math.cos(a) * 0.34
				const v = Math.sin(a) * 0.34
				bar([at - u, 0.36 - v, 0], [at + u, 0.36 + v, 0], 0.004, BLACK)
			})
		}
		const hub: Vec3 = [-0.1, 0.34, 0]
		const seat: Vec3 = [-0.24, 0.84, 0]
		const head: Vec3 = [0.36, 0.86, 0]
		for (const pair of [
			[[-0.55, 0.36, 0], hub],
			[[-0.55, 0.36, 0], seat],
			[hub, seat],
			[hub, head],
			[seat, head],
			[head, [0.55, 0.36, 0]]
		] as const) {
			bar(pair[0], pair[1], 0.022, ORANGE)
		}
		bar(head, [0.33, 1.02, 0], 0.018, BLACK)
		bar([0.33, 1.02, -0.22], [0.33, 1.02, 0.22], 0.018, BLACK)
		p.box(-0.26, 0.92, 0, 0.26, 0.06, 0.13, {bevel: 0.02, tint: BLACK}).box(0.55, 0.86, 0.02, 0.34, 0.24, 0.3, {
			bevel: 0.01,
			tint: WOOD
		})
	})
}

function redGate(t: Town, z: number, wide: number) {
	const h = 6.4
	for (const q of [-1, 1]) t.pile('wall').box(q * wide, h / 2, z, 0.62, h, 0.62, {bevel: 0.06, tint: RED})
	t.pile('wall')
		.box(0, h + 0.1, z, wide * 2.56, 0.5, 0.8, {bevel: 0.08, tint: RED})
		.box(0, Number.decrement(h), z, wide * 2.14, 0.4, 0.45, {bevel: 0.05, tint: RED})
	t.pile('wall').box(0, h + 0.55, z, wide * 2.74, 0.3, 1, {bevel: 0.06, tint: BLACK})
}

// The street behind the painted wall: nobody fights there, but it goes on.
function northStreet(t: Town) {
	const s = -2.9
	for (const one of [
		[5.4, -20.5, {door: -0.34, h: 5.4, long: 8, shop: 0.12, wide: 6.4}],
		[5, -31.5, {door: 0.3, h: 7.9, long: 8.6, shop: -0.2, wide: 6}],
		[5.4, -43, {h: 5.2, long: 9, shop: 0.2, wide: 7}],
		[5.1, -55, {h: 8.4, long: 9, wide: 6.2}],
		[5.5, -66, {h: 5.2, long: 8, shop: 0, wide: 6.6}]
	] as const) {
		t.stand([one[0], 0, one[1] + s], 0, () => {
			house(t, one[2])
		})
	}
	t.stand([EDGE, 0, GATE - 0.4], 0, () => {
		edge(t, GATE - END, [4, 9])
	})
	for (const z of [-19, -35, -58]) pole(t, -4.4, z + s, 6)
	line(t, [-4.4, 5.8, -19 + s], [5.4, 5.6, -17.5 + s], 1, 'flags')
	line(t, [-4.4, 5.2, -19 + s], [1.2, 6.2, -14 + s], 0.7, 'lanterns')
	line(t, [-4.4, 5.8, -35 + s], [5, 7.2, -30 + s], 1.1, 'flags')
	line(t, [-4.4, 5.3, -35 + s], [5, 6.8, -34 + s], 0.9, 'lanterns')
	line(t, [-4.3, 5.8, -58 + s], [5.1, 6.5, -53 + s], 1, 'flags')
	for (const z of [-24, -39, -52, -64]) streetLamp(t, 3.8, z + s, -1)
	crate(t, 4.3, -23.6 + s, 1.1, -0.3)
	crate(t, -3.7, -21.5 + s, 1, 0.5)
	crate(t, 4, -47.5 + s)
	for (const one of [
		[4.4, -25.9],
		[4.3, -36.2],
		[4.8, -38.8],
		[5, -49],
		[4.6, -60]
	] as const) {
		pot(t, one[0], one[1] + s, t.r(0.4, 0.55))
	}
	bicycle(t, 3.9, -27 + s, 0)
	youngTree(t, -6.4, -31 + s, 0.75)
	redGate(t, -62 + s, 4.3)
	t.pile('wall').box(-3.5, 0.42, -26.5 + s, 2.4, 0.84, 0.6, {bevel: 0.09, ry: 0.5})
	forRange(0, 9, 1, i => {
		t.pile('wall', 'under').box(0, -0.12 - i * 0.24, END - 1.3 - i * 0.6, 9.4, 0.24, 0.66, {bevel: 0.03, tint: BONE})
	})
	t.heap([0, -42, 4.4, 26, 520])
	t.vent([5, 3, -18.6 + s])
	t.vent([4.9, 3, -34 + s])
}

// Three sides of the square: houses to the east and south, the open edge to the west.
function square(t: Town) {
	for (const one of [
		[-9.8, {door: 0.3, h: 7.6, long: 8.6, shop: -0.2, wide: 6}],
		[0, {door: -0.34, h: 5.2, long: 8.4, shop: 0.14, wide: 6.4}],
		[9.8, {h: 8.2, long: 8.6, wide: 6.2}]
	] as const) {
		t.stand([16.3, 0, one[0]], 0, () => {
			house(t, one[1])
		})
	}
	for (const one of [
		[9.6, {h: 5.4, long: 8.4, shop: 0.1, wide: 6}],
		[-0.4, {door: 0.3, h: 8, long: 8.6, wide: 6.2}],
		[-10.2, {door: 0.32, h: 5, long: 8.2, shop: -0.16, wide: 6}]
	] as const) {
		t.stand([one[0], 0, 16.3], -QUARTER, () => {
			house(t, one[1])
		})
	}
	t.stand([12.4, 0, -16.6], QUARTER, () => {
		house(t, {h: 9.6, long: 7.2, wide: 6})
	})
	t.stand([-14.9, 0, 15.4], 0, () => {
		edge(t, 30.9, [2])
	})
	// The land is north of this piece of it.
	t.stand([EDGE - 1.6, 0, GATE], -QUARTER, () => {
		edge(t, 8.6, [])
	})
	t.stand([7.3, 0, -10.9], 0, () => {
		maskWall(t)
	})
	orangeTree(t, -5, -17.1)
	bicycle(t, -4.7, -15.6, 0.06)
	youngTree(t, 15.6, 5, 0.85)
	youngTree(t, 4.6, 15.8, 0.8)
	// A fence across the street: this far and no further.
	const fence = t.pile('plain')
	for (const x of [-2.9, -1.6, -0.3, 1]) fence.box(x, 0.55, GATE, 0.12, 1.1, 0.12, {bevel: 0.015, tint: BLACK})
	for (const y of [0.45, 0.88]) fence.box(-0.95, y, GATE + 0.08, 4.1, 0.2, 0.06, {bevel: 0.012, tint: ORANGE})
	pole(t, -15.4, -13.4, 6.6)
	pole(t, -15.4, 0.6, 6.4)
	pole(t, -15.4, 13, 6.4)
	line(t, [-15.4, 6.4, -13.4], [1.2, 7, -15.9], 1, 'flags', 24)
	line(t, [-15.4, 6.2, 0.6], [16.2, 6.6, -6.5], 1.3, 'flags', 40)
	line(t, [-15.4, 5.9, 0.6], [1.3, 6.9, -16], 1.1, 'lanterns', 25)
	line(t, [-15.4, 6.2, 13], [16.2, 5, 4], 1.3, 'flags', 42)
	line(t, [8, 6.9, -15.9], [16.2, 5.2, -4], 0.8, 'lanterns', 19)
	line(t, [-15.4, 5.8, 13], [4, 5.6, 16.2], 0.9, 'lanterns', 25)
	streetLamp(t, 8.9, -15.6, -1)
	streetLamp(t, -14.9, 6.6, 1)
	streetLamp(t, 15.6, 14.6, -1)
	crate(t, 9.9, -15.5)
	crate(t, 15.5, 4.6, 1.1, -0.3)
	crate(t, -14.9, -14.9, 0.9, 0.5)
	for (const one of [
		[15.5, -4.9],
		[15.6, -14.8],
		[8.6, 15.7],
		[-5, 15.7],
		[15.7, 6.3]
	] as const) {
		pot(t, one[0], one[1], t.r(0.4, 0.55))
	}
	// Beside the square: its stones sink.
	for (const one of [
		[-1.3, -15.6, 0.4],
		[15.7, -1.1, 1.2],
		[-2.3, 15.5, 2.2],
		[6.6, -15.5, 0.7],
		[-9.6, 15.6, 1.9],
		[15.6, 9, 0.3]
	] as const) {
		t.pile('post').box(one[0], 0.012, one[1], 0.26, 0.012, 0.34, {
			air: true,
			area: [0.5, 0.5],
			bevel: 0.002,
			pen: 0.6,
			ry: one[2]
		})
	}
	t.heap([0, 0, 14.5, 14.5, 900])
	t.vent([15.9, 3, -9])
	t.vent([2.4, 0.05, -12])
	forRange(0, 260, 1, () => {
		const along = t.r() < 0.5
		const row = Number.round(t.r(-14, 14), 0)
		const x = along ? t.r(-14, 14) : row + (Math.abs(Math.floor(t.r(-14, 14))) % 2) * 0.5
		t.tuft([x, 0, along ? row : t.r(-14, 14)], {d: along ? 0.03 : 0.1, n: 9, tall: 0.35, w: along ? 0.1 : 0.03})
	})
	for (const one of [
		[-3.9, 0, -4.4, 0.4],
		[-3.3, 0, -5, 2.6],
		[-4.5, 0, -5.6, 1.2],
		[-15.5, 1, -3.4, 0.3],
		[-15.5, 1, -4, 2.8],
		[4.2, 7.25, -16.2, 0.2],
		[3.5, 7.25, -16.2, 2]
	] as const) {
		t.bird({at: [one[0], one[1], one[2]], yaw: one[3]})
	}
}

// Everything round the square and the street is paved; the square itself lies on its own stones.
function paving(t: Town) {
	for (const one of [
		[-5.5, Number.decrement(END), 16.4, -15],
		[-15.6, -16, -5.5, -15],
		[-15.6, -15, -15, 16.4],
		[15, -15, 17, 16.4],
		[-15, 15, 15, 16.4]
	] as const) {
		const a: Vec3 = [one[0], 0, one[1]]
		const b: Vec3 = [one[0], 0, one[3]]
		const c: Vec3 = [one[2], 0, one[3]]
		const d: Vec3 = [one[2], 0, one[1]]
		t.pile('pave', 'under').tri([a, b, c], [0, 1, 0], p => [p[0], p[2]])
		t.pile('pave', 'under').tri([a, c, d], [0, 1, 0], p => [p[0], p[2]])
	}
}

export function buildStreet() {
	const t = new Town(5)
	paving(t)
	square(t)
	northStreet(t)
	// Over the land: hills, a line of arches, roofs like ours.
	const far = t.pile('wall', 'far')
	far.box(-330, -38, -60, 620, 4, 900, {air: true, bare: true, tint: [0.5, 0.56, 0.36]})
	forRange(0, 13, 1, i => {
		const x = -330 + i * 34
		const z = -250 + Math.sin(i * 0.4) * 24
		far
			.box(x, -26, z, 6.5, 48, 8, {air: true, bevel: 0.3, tint: STONE})
			.box(x + 17, -1.7, z, 35, 3.4, 9, {air: true, bevel: 0.25, tint: STONE})
		for (const q of [-1, 1]) {
			forRange(0, 3, 1, k => {
				far.box(x + 17 + q * (12.6 - k * 3.6), -4.6 + k * 0.9, z, 4.2, 4.6 - k * 1.5, 7.4, {
					air: true,
					bevel: 0.15,
					rz: q * (0.75 - k * 0.24),
					tint: STONE
				})
			})
		}
	})
	forRange(0, 46, 1, () => {
		const x = t.r(-300, -50)
		const z = t.r(-210, 190)
		const h = t.r(5, 12)
		const y = -34 - x * 0.02
		far.box(x, y + h / 2, z, t.r(6, 11), h, t.r(7, 12), {air: true, bevel: 0.1, tint: BONE})
		for (const q of [-1, 1]) {
			far.box(x + q * 2.8, y + h + 1.6, z, 7, 0.3, 12, {air: true, bevel: 0.06, rz: -q * PITCH, tint: RED})
		}
	})
	forRange(0, 15, 1, i => {
		const a = -0.2 + i * 0.26
		const d = t.r(330, 460)
		const at: Vec3 = [-Math.sin(a) * d, -52, -Math.cos(a) * d]
		const wide = t.r(70, 120)
		const tall = t.r(60, 125)
		function ring(y: number, k: number) {
			return Array.makeBy(7, j => {
				const turn = (j / 7) * Math.PI * 2
				const r = wide * k * t.r(0.75, 1.15)
				return Tuple.make(at[0] + Math.cos(turn) * r, at[1] + y * tall * t.r(0.92, 1.05), at[2] + Math.sin(turn) * r)
			})
		}
		t.pile('wall', 'far').loft(
			[ring(0, 1), ring(0.45, 0.62), ring(0.8, 0.34), ring(1, 0.1)],
			p => [p[0] / 9, p[1] / 9],
			{tint: [0.62, 0.6, 0.62]}
		)
	})
	return t
}

export const STREET: PlaceSpec = {
	build: buildStreet,
	homes: [
		[0, 10.5],
		[-2.6, 11.4],
		[2.6, 11.4],
		[-5, 10.4],
		[5, 10.4],
		[-1.4, 13],
		[1.4, 13],
		[-3.9, 13]
	],
	id: 'street',
	items: [
		['spear', -12.2, -4],
		['shield', 12.2, -4],
		['hook', -12.2, 8]
	],
	map: Array.makeBy(6, () => Array.makeBy(6, Function.constant(0))),
	name: 'The Edge of the Red Roofs',
	stubs: [
		[-6.5, -6.5],
		[6.5, -6.5],
		[-6.5, 5.5],
		[6.5, 5.5]
	]
}
