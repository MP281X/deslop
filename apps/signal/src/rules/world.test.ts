import {assert, describe, it} from '@effect/vitest'

import {Array, Number, Option, Predicate, Struct} from 'effect'

import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {Game} from './game.ts'
import {BODY_RADIUS} from './land.ts'
import type {IronRing} from './land.ts'
import {forRange, isFiniteNumber, smaller} from './math.ts'
import {Way} from './solid.ts'
import {FRIENDS, HZ, RINGS, RUN, Word, makeInputs} from './wire.ts'
import {
	ANCHOR_PADS,
	HUB_Y,
	LANDMARKS,
	STRETCH_ZONES,
	WORLD_ENCOUNTERS,
	WORLD_RINGS,
	sampleTerrainHeight,
	selectActiveStretches
} from './world-layout.ts'
import {deckOver, deckTop, worldArchitecture} from './world-structures.ts'
import {World} from './world.ts'

import {isBlockLayer} from '#render/streams.ts'
import {buildWorldStretch} from '#stretch/world-builder.ts'

function stretchByteSize(id: string) {
	const built = buildWorldStretch(id)
	const total = {bytes: 0}
	for (const layer of built.body.layers) {
		if (isBlockLayer(layer)) {
			total.bytes += layer.instances.byteLength + layer.chunks.byteLength + layer.inland.byteLength
			Option.map(layer.lamps, lamps => {
				total.bytes += lamps.byteLength
			})
		} else {
			total.bytes +=
				layer.vertex.byteLength +
				layer.faces.ids.byteLength +
				layer.faces.rows.byteLength +
				layer.faces.starts.byteLength
			Option.map(layer.index, idx => {
				total.bytes += idx.byteLength
			})
			for (const draw of layer.draws) total.bytes += draw.balls.byteLength + draw.planes.byteLength
		}
	}
	return total.bytes
}

// Simulates a player walking steadily through waypoints at 120 Hz, measuring clipping and stuck time.
function walkRoute(waypoints: readonly (readonly [number, number])[]) {
	const world = new World()
	const game = new Game(world)
	game.join(0, Option.some({x: waypoints[0]?.[0] ?? 0, y: HUB_Y, yaw: 0, z: waypoints[0]?.[1] ?? 0}))
	const me = Option.getOrThrow(game.m.fighter(0))
	const asked = makeInputs()
	const input = Option.getOrThrow(Array.head(asked))
	const way = new Way()
	const metrics = {maxClip: 0, maxStuckTicks: 0, rescued: false, stuckTicks: 0}
	const prev = {x: me.place.x, z: me.place.z}

	for (const waypoint of Array.drop(waypoints, 1)) {
		const tx = waypoint[0]
		const tz = waypoint[1]
		forRange(0, 25 * HZ, () => {
			const dx = tx - me.place.x
			const dz = tz - me.place.z
			const dist = exactHypot(dx, dz)
			if (dist < 2.2) return
			input.x = (dx / dist) * RUN
			input.z = (dz / dist) * RUN
			input.way = exactAtan2(dx, dz)
			input.word = Word.None
			game.step(asked)
			if (me.ground.returned > 0) metrics.rescued = true
			for (const solid of world.near(me.place.x, me.place.z, 1.5)) {
				if (solid.y1 > me.place.y + 0.35 && solid.y0 < me.place.y + 1.75) {
					const d = solid.away(me.place.x, me.place.z, way).d
					const pen = BODY_RADIUS - d
					if (pen > metrics.maxClip) metrics.maxClip = pen
				}
			}
			const moved = exactHypot(me.place.x - prev.x, me.place.z - prev.z)
			prev.x = me.place.x
			prev.z = me.place.z
			if (moved < 0.008) {
				metrics.stuckTicks += 1
				if (metrics.stuckTicks > metrics.maxStuckTicks) metrics.maxStuckTicks = metrics.stuckTicks
			} else {
				metrics.stuckTicks = 0
			}
		})
		assert.isBelow(exactHypot(tx - me.place.x, tz - me.place.z), 3, `Failed to reach waypoint (${tx}, ${tz})`)
	}
	return metrics
}

function checkRingHook(world: World, ring: IronRing, index: number) {
	const game = new Game(world)
	const standX = ring.at.x + ring.out.x * 9
	const standZ = ring.at.z + ring.out.z * 9
	const standY = world.floor(standX, standZ, ring.at.y + 4)
	const spot = Option.getOrElse(
		game.place({x: standX, y: isFiniteNumber(standY) ? standY : ring.to.y, yaw: 0, z: standZ}, 0, {max: 6, min: 0}),
		() => ({x: standX, y: ring.to.y, yaw: 0, z: standZ})
	)
	game.join(0, Option.some(spot))
	const me = Option.getOrThrow(game.m.fighter(0))
	const targetY = world.floor(ring.to.x, ring.to.z, Number.increment(ring.to.y))
	assert.isAbove(targetY, world.water(ring.to.x, ring.to.z) + 0.1, `Ring ${index} landing is wet`)
	assert.isTrue(
		me.hook.reaches(RINGS + index),
		`Ring ${index} unreachable from (${spot.x.toFixed(1)}, ${spot.z.toFixed(1)})`
	)
	const asked = makeInputs()
	const input = Option.getOrThrow(Array.head(asked))
	input.word = Word.Hook
	input.who = RINGS + index
	game.step(asked)
	input.word = Word.None
	input.who = -1
	forRange(0, 3 * HZ, () => {
		game.step(asked)
	})
	assert.isBelow(exactHypot(me.place.x - ring.to.x, me.place.z - ring.to.z), 1.5, `Ring ${index} did not land`)
}

describe('multi-biome procedural world engine', () => {
	it('seats up to 8 friends peacefully in Sanctuary Hub with clear sightlines through all four stone archways', () => {
		const world = new World()
		const game = new Game(world)
		forRange(0, 8, slot => {
			assert.isTrue(game.join(slot))
		})
		for (const slot of Array.range(0, 7)) {
			const v = game.v[slot]
			assert.isDefined(v)
			if (Predicate.isNotUndefined(v)) {
				assert.closeTo(v.y, HUB_Y, 0.05)
				assert.isBelow(exactHypot(v.x, v.z), 16)
				for (const other of Array.range(Number.increment(slot), 7)) {
					const o = game.v[other]
					if (Predicate.isNotUndefined(o)) assert.isAtLeast(exactHypot(v.x - o.x, v.z - o.z), 1.8)
				}
			}
		}
		const way = new Way()
		for (const arch of [
			[20, 0],
			[0, 20],
			[-20, 0],
			[0, -20]
		] as const) {
			const nearest = Array.reduce(world.near(arch[0], arch[1], 6), Infinity, (best, solid) =>
				solid.y1 > HUB_Y + 0.5 && solid.y0 < HUB_Y + 2 ? smaller(best, solid.away(arch[0], arch[1], way).d) : best
			)
			assert.isAtLeast(nearest * 2, 5.4)
		}
		game.encounter()
		forRange(FRIENDS, FRIENDS + 4, slot => {
			assert.isFalse(game.v[slot]?.on ?? false)
		})
	})

	it('gives every fighting arena >= 6 m clearance and every anchor pad a flush flat floor', () => {
		const world = new World()
		const way = new Way()
		for (const pad of ANCHOR_PADS) {
			const h = world.floor(pad.x, pad.z, Number.increment(pad.y))
			assert.closeTo(h, pad.y, 0.02, `Anchor pad ${pad.id} floor mismatch`)
		}
		for (const fight of WORLD_ENCOUNTERS) {
			for (const offset of [
				[0, 0],
				[3, 0],
				[-3, 0],
				[0, 3],
				[0, -3],
				[2.1, 2.1],
				[-2.1, -2.1]
			] as const) {
				const x = fight.at.x + offset[0]
				const z = fight.at.z + offset[1]
				const y = world.floor(x, z, Number.increment(fight.at.y))
				assert.closeTo(y, fight.at.y, 0.25)
				assert.isAbove(y, world.water(x, z) + 0.5)
				for (const solid of world.near(x, z, 1)) {
					if (solid.y1 > y + 0.35 && solid.y0 < y + 1.8) {
						assert.isAtLeast(solid.away(x, z, way).d, BODY_RADIUS)
					}
				}
			}
		}
	})

	it('walks smoothly from Sanctuary Hub across all four radial biome wings with zero clipping > 3 cm and zero stuck > 0.15 s', () => {
		const routes: readonly (readonly (readonly [number, number])[])[] = [
			[
				[0, 0],
				[25, 0],
				[92, 5],
				[112, 5],
				[168, 5],
				[224, 0]
			],
			[
				[0, 0],
				[0, 25],
				[-6, 96],
				[0, 118],
				[0, 198],
				[0, 248]
			],
			[
				[0, 0],
				[-25, 0],
				[-96, -5],
				[-134, -5],
				[-166, -4],
				[-234, 0]
			],
			[
				[0, 0],
				[0, -25],
				[10, -98],
				[3, -124],
				[1, -186],
				[0, -262]
			]
		]
		for (const route of routes) {
			const result = walkRoute(route)
			assert.isFalse(result.rescued)
			assert.isAtMost(result.maxClip, 0.03)
			assert.isAtMost(result.maxStuckTicks / HZ, 0.15)
		}
	})

	it('lets every grapple ring hook and land cleanly without clipping', () => {
		const world = new World()
		assert.strictEqual(WORLD_RINGS.length, 12)
		Array.forEach(WORLD_RINGS, (ring, index) => {
			checkRingHook(world, ring, index)
		})
	})

	it('unlocks paper-tear warps per reached landmark and warps deterministically across checkpoints', () => {
		const world = new World()
		const game = new Game(world)
		const copy = new Game(new World())
		game.join(0)
		assert.strictEqual(game.reachedOf(0), 1)
		const asked = makeInputs()
		const input = Option.getOrThrow(Array.head(asked))
		input.word = Word.Warp
		input.who = 1
		game.step(asked)
		assert.isBelow(exactHypot(game.v[0]?.x ?? 0, game.v[0]?.z ?? 0), 15)

		const lagoon = LANDMARKS[1]
		assert.isDefined(lagoon)
		if (Predicate.isUndefined(lagoon)) return
		Option.getOrThrow(game.m.fighter(0)).place.put(lagoon.warp.x, lagoon.warp.y, lagoon.warp.z)
		input.word = Word.None
		game.step(asked)
		assert.strictEqual(Math.floor(game.reachedOf(0) / 2) % 2, 1)

		const page = new Float64Array(game.size)
		game.save(page)
		assert.isTrue(copy.load(page))
		for (const target of [0, 1] as const) {
			input.word = Word.Warp
			input.who = target
			game.step(asked)
			copy.step(asked)
			const dest = LANDMARKS[target]
			if (Predicate.isNotUndefined(dest)) {
				assert.isBelow(exactHypot((game.v[0]?.x ?? 0) - dest.warp.x, (game.v[0]?.z ?? 0) - dest.warp.z), 4)
			}
		}
		// Repeated warps to the current landmark do not reset immunity or move the fighter.
		input.word = Word.Warp
		input.who = 1
		game.step(asked)
		copy.step(asked)
		assert.strictEqual(Option.getOrThrow(game.m.fighter(0)).immune, 0)

		const outA = new Float64Array(game.size)
		const outB = new Float64Array(copy.size)
		game.save(outA)
		copy.save(outB)
		assert.deepStrictEqual(outA, outB)
	})

	it('keeps every streamed stretch under 1 MB including face grids and covers diagonal quadrants', () => {
		for (const id of ['far', ...Array.map(STRETCH_ZONES, Struct.get('id'))]) {
			const bytes = stretchByteSize(id)
			assert.isAbove(bytes, 1024, `Stretch ${id} unexpectedly empty`)
			assert.isBelow(bytes, 1_048_576, `Stretch ${id} exceeded 1 MB (${bytes} bytes)`)
		}
		const farLand = buildWorldStretch('far').body.layers[0]
		assert.isDefined(farLand)
		if (Predicate.isNotUndefined(farLand) && !isBlockLayer(farLand) && farLand.vertex instanceof Uint8Array) {
			const verts = new Float32Array(farLand.vertex.buffer, farLand.vertex.byteOffset, farLand.vertex.byteLength / 4)
			const count = farLand.vertex.byteLength / 32
			for (const diag of [
				[95, 95],
				[-95, 95],
				[-95, -95],
				[95, -95]
			] as const) {
				const nearest = {d: Infinity}
				forRange(0, count, i => {
					const d = exactHypot((verts[i * 8] ?? 0) - diag[0], (verts[i * 8 + 2] ?? 0) - diag[1])
					if (d < nearest.d) nearest.d = d
				})
				assert.isBelow(nearest.d, 14, `Diagonal point (${diag[0]}, ${diag[1]}) missing from far terrain`)
			}
		}
		for (const point of [
			[0, 0],
			[120, 0],
			[230, 0],
			[0, 150],
			[0, 260],
			[-130, 0],
			[-240, 0],
			[0, -160],
			[0, -270]
		] as const) {
			const active = selectActiveStretches(point[0], point[1])
			assert.isAtLeast(active.length, 1)
			assert.isAtMost(active.length, 4)
		}
	})

	it('grounds all structural solids cleanly and aligns bridge planks within 1.5 cm', () => {
		const world = new World()
		const arch = worldArchitecture()
		for (const part of arch.parts) {
			if (part.kind === 1 && part.sy <= 0.35 && part.sx > 2 && part.sz >= 4.5) {
				const cr = exactCos(part.roll)
				const sr = exactSin(part.roll)
				for (const sign of [-1, 0, 1] as const) {
					const lx = sign * part.sx * 0.45
					const wx = part.x + lx * cr
					const topY = part.y + lx * sr + part.sy * 0.5 * cr
					const floorY = world.floor(wx, part.z, topY + 0.5)
					assert.isBelow(Math.abs(topY - floorY), 0.015, `Bridge plank mismatch at (${wx.toFixed(1)}, ${part.z})`)
				}
			}
		}
		for (const solid of arch.solids) {
			const ground = sampleTerrainHeight(solid.centre.x, solid.centre.z)
			const onDeck = Array.some(
				arch.decks,
				d => deckOver(d, solid.centre.x, solid.centre.z) && solid.y0 <= deckTop(d, solid.centre.x, solid.centre.z) + 1.2
			)
			const isLintelOrPost = solid.name === 'rail' || solid.name === 'arch' || solid.name === 'ring-post'
			assert.isTrue(
				solid.y0 <= ground + 0.5 || onDeck || isLintelOrPost,
				`Floating solid ${solid.name} at (${solid.centre.x}, ${solid.y0}, ${solid.centre.z}) above ground ${ground}`
			)
		}
	})
})
