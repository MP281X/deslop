// The answers of the light as bytes: the sheet every surface reads, and a small map of the road for whatever moves on it.
import {Array, Number, Struct, Tuple} from 'effect'

import {WEAR} from './foundry-clay.ts'
import type {Ask} from './foundry-crew.ts'
import {nearest} from './foundry-faces.ts'
import type {Line} from './foundry-line.ts'
import {NET_WIDTH, pointOf} from './foundry-net.ts'
import type {Chart, LightNet} from './foundry-net.ts'
import {KIND} from './foundry-wear.ts'

import {clamp, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Left, far, wide and deep in metres, and how many points it has.
const MAP = {deep: 84, far: -78, high: 168, left: -16, long: 60, wide: 120} as const
const ROUND = Array.flatMap([-1, 0, 1], y => Array.map([-1, 0, 1], x => Tuple.make(x, y)))

export function toByte(value: number) {
	return clamp(nearest(value * 255), 0, 255)
}

type Patch = {readonly high: number; readonly wide: number}

function beside(patch: Patch, index: number) {
	const x = index % patch.wide
	const y = Math.floor(index / patch.wide)
	return Array.flatMap(ROUND, one => {
		const [right, down] = one
		const column = x + right
		const row = y + down
		return column < 0 || row < 0 || column >= patch.wide || row >= patch.high
			? []
			: [{index: row * patch.wide + column, weight: (2 - Math.abs(right)) * (2 - Math.abs(down))}]
	})
}

// Points that lie inside something borrow from their neighbours, a ring at a time.
function heal(patch: Patch, layers: readonly Float32Array[], isGood: Uint8Array, rings: number) {
	if (rings === 0 || isGood.every(good => good === 1) || isGood.every(good => good === 0)) return
	heal(
		patch,
		layers,
		isGood.map((good, index) => {
			if (good === 1) return 1
			const close = Array.filter(beside(patch, index), one => isGood[one.index] === 1)
			if (Array.isArrayEmpty(close)) return 0
			for (const layer of layers) {
				layer[index] = Number.sumAll(Array.map(close, one => layer[one.index] ?? 0)) / close.length
			}
			return 1
		}),
		Number.decrement(rings)
	)
}

// Under the roof it is quiet and nearly black.
function roofAt(spot: Vec3) {
	const [x, y, z] = spot
	if (x >= 1 || z <= -24 || y <= 3.4) return 1
	return 1 - 0.72 * Number.min(1, (y - 3.4) / 2.2) * Number.min(1, (1 - x) / 2) * Number.min(1, (z + 24) / 5)
}

function paint(sheet: Uint8Array, net: LightNet, chart: Chart, lit: Float32Array) {
	const patch = {high: chart.high, wide: chart.wide}
	const slots = Array.makeBy(patch.high * patch.wide, index => {
		const row = chart.y + Math.floor(index / patch.wide)
		return (net.slots[row * NET_WIDTH + chart.x + (index % patch.wide)] ?? 0) * 5
	})
	const layers = Array.map([0, 1, 2, 3], layer => Float32Array.from(slots, slot => lit[slot + layer] ?? 0))
	heal(
		patch,
		layers,
		Uint8Array.from(slots, slot => ((lit[slot + 4] ?? 0) < 0.3 ? 1 : 0)),
		6
	)
	const [sun = new Float32Array(), ...rest] = layers
	const [sky = sun, warm = sun, near = sun] = Array.map(rest, layer =>
		layer.map((_value, index) => {
			const close = beside(patch, index)
			return (
				Number.sumAll(Array.map(close, one => (layer[one.index] ?? 0) * one.weight)) /
				Number.sumAll(Array.map(close, Struct.get('weight')))
			)
		})
	)
	const isRock = chart.surface.wear === WEAR.rock && chart.surface.kind === KIND.sheet
	forRange(0, slots.length, index => {
		const column = index % patch.wide
		const row = Math.floor(index / patch.wide)
		const at = chart.surface.plane.place(...pointOf(chart, column, row))
		const roof = roofAt(at)
		sheet.set(
			[
				isRock && at[2] > -60 ? 0 : toByte(sun[index] ?? 0),
				toByte(Math.sqrt(((sky[index] ?? 0) * roof) / 0.8)),
				toByte(Math.sqrt(((warm[index] ?? 0) * roof) / 1.6)),
				toByte(near[index] ?? 0)
			],
			((chart.y + row) * NET_WIDTH + chart.x + column) * 4
		)
	})
}

// One light after the other, each row as steps from point to point: neighbours are alike, so that packs far smaller.
export function sheetOf(net: LightNet, lit: Float32Array) {
	const sheet = new Uint8Array(NET_WIDTH * net.high * 4)
	for (const chart of net.charts) paint(sheet, net, chart, lit)
	const size = NET_WIDTH * net.high
	return Uint8Array.from({length: size * 4}, (_, index) => {
		const light = Math.floor(index / size)
		const point = (index % size) * 4 + light
		const own = nearest((sheet[point] ?? 0) / 4)
		return index % NET_WIDTH === 0 ? own : own - nearest((sheet[point - 4] ?? 0) / 4)
	})
}

// A metre above the road.
export function mapOf(line: Line, ask: Ask) {
	const asked = Array.flatMap(Array.range(0, Number.decrement(MAP.high)), row =>
		Array.flatMap(Array.range(0, Number.decrement(MAP.wide)), column => {
			const x = MAP.left + ((column + 0.5) / MAP.wide) * MAP.long
			const z = MAP.far + ((row + 0.5) / MAP.high) * MAP.deep
			return [x, Number.increment(line.bent(line.near(x, z, 9).far, 0).at[1]), z, 0, 1, 0]
		})
	)
	const lit = ask('spot', Float32Array.from(asked))
	const bytes = Array.flatMap(Array.range(0, Number.decrement(MAP.wide * MAP.high)), index => [
		toByte(lit[index * 5] ?? 0),
		toByte(Math.sqrt((lit[Number.increment(index * 5)] ?? 0) / 0.8)),
		toByte(Math.sqrt((lit[index * 5 + 2] ?? 0) / 1.6)),
		255
	])
	return {bytes: Uint8Array.from(bytes), size: [MAP.wide, MAP.high, MAP.left, MAP.far, MAP.long, MAP.deep]}
}
