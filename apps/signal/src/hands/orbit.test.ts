import {assert, it} from '@effect/vitest'

import {Array, Equal, Function, HashMap, MutableRef, Number, Option, Predicate, Struct, pipe} from 'effect'

import {Camera} from './camera.ts'
import {bearing} from './framing.ts'
import {zonesOf} from './glass.ts'
import type {Edges} from './glass.ts'
import {Grab, isClear} from './grab.ts'
import {Lens} from './lens.ts'
import type {Seen} from './lens.ts'
import {large} from './room.ts'
import {Touch} from './touch.ts'

import {hand} from '#menu/settings.ts'
import {Country} from '#rules/country.ts'
import {Game} from '#rules/game.ts'
import {handlingOf} from '#rules/handling.ts'
import type {House} from '#rules/house.ts'
import {numberOfEnemy} from '#rules/kinds.ts'
import {RAD, forRange, larger} from '#rules/math.ts'
import type {Spot} from '#rules/math.ts'
import {Cut, Way, makeBox} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {REALM} from '#rules/survey.ts'
import {terrain} from '#rules/terrain.ts'
import type {Floor} from '#rules/terrain.ts'
import {Vec} from '#rules/vector.ts'
import type {Site} from '#rules/ward.ts'
import {FRIENDS, HZ, Word} from '#rules/wire.ts'
import {createTestLand} from '#test/land.ts'

it('takes direction from the landing point, not the changing reach of the thumb', () => {
	for (const x of [140, 38]) {
		for (const sign of [-1, 1]) {
			const touch = new Touch()
			touch.resize({high: 678, left: 0, low: 0, right: 0, top: 0, wide: 466})
			const center = {id: 1, x, y: 470}
			touch.down({...center, at: 0, still: false})
			forRange(0, 145, i => {
				const angle = (sign * i * Math.PI) / 36
				const sweep = i <= 72 ? 100 : 75 + 32 * Math.cos(angle * 4)
				const radius = x === 38 ? 35 : sweep
				const at = 50 + (i * 1000) / HZ
				touch.move({at, id: 1, x: x + Math.sin(angle) * radius, y: 470 - Math.cos(angle) * radius})
				touch.tick(at)
				const error = bearing(Math.atan2(touch.stick.x, touch.stick.y) - angle)
				assert.isBelow(Math.abs(error), 5 * RAD)
				if (x === 140 && i <= 72) assert.isAbove(Math.hypot(touch.stick.x, touch.stick.y), 1.1)
			})
			touch.move({...center, at: 1260})
			touch.tick(1260)
			assert.strictEqual(Math.hypot(touch.stick.x, touch.stick.y), 0)
		}
	}
})

it('follows across the angle seam, yields until release and lets go on unlock', () => {
	const land = {...createTestLand(), near: () => []}
	const game = new Game(land)
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
	game.join(FRIENDS, Option.some({x: 0, y: 0, yaw: Math.PI, z: 7}))
	const me = Option.getOrThrow(game.m.fighter(0))
	const foe = Option.getOrThrow(game.m.fighter(FRIENDS))
	const player = {foe: (slot: number) => game.m.fighter(slot), land, me, untilRise: Infinity}
	const camera = new Camera(land)
	const track = camera.track
	function picture(
		angle: number,
		input: {readonly held?: boolean; readonly toggle?: boolean; readonly x?: number} = {}
	) {
		foe.place.put(7 * Math.sin(angle), 0, 7 * Math.cos(angle))
		foe.rig.chest.at.put(foe.place.x, 1.3, foe.place.z)
		track.turn({held: input.held === true, toggle: input.toggle === true, wheel: 0, x: input.x ?? 0, y: 0})
		track.choose(player, 1 / HZ)
		const before: number = track.yaw
		camera.step(1 / HZ, Option.some(player), {aspect: 466 / 678, calm: false, standing: []})
		assert.isBelow(Math.abs(bearing(track.yaw - before)), 4 * RAD)
	}
	picture(0)
	picture(0, {toggle: true})
	forRange(0, 480, i => {
		const angle = i / HZ
		picture(angle)
		assert.isTrue(camera.view.seen(foe.rig.chest.at))
		assert.isBelow(Math.abs(bearing(track.yaw - angle)), 10 * RAD)
	})
	picture(4, {held: true, x: 150})
	const manual: number = track.yaw
	forRange(0, 180, i => picture(4 + i / HZ, {held: true}))
	assert.strictEqual(track.yaw, manual)
	forRange(0, 120, () => picture(5.5))
	assert.isBelow(Math.abs(bearing(track.yaw - 5.5)), 3 * RAD)
	picture(5.5, {toggle: true})
	const free: number = track.yaw
	forRange(0, 120, () => picture(6))
	assert.strictEqual(track.yaw, free)
	assert.strictEqual(track.slot, -1)
})

// He, and enemies where they stand, seen on a phone.
function watching(name: Parameters<typeof numberOfEnemy>[0], near: () => readonly Solid[], ...spots: readonly Spot[]) {
	const land = {...createTestLand(), near}
	const game = new Game(land)
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
	const enemies = Array.map(spots, (spot, nth) => {
		game.join(FRIENDS + nth, Option.some({...spot, yaw: Math.PI}), {ground: 0, kind: numberOfEnemy(name), nth})
		return Option.getOrThrow(game.m.fighter(FRIENDS + nth))
	})
	const me = Option.getOrThrow(game.m.fighter(0))
	const player = {foe: (slot: number) => game.m.fighter(slot), land, me, untilRise: Infinity}
	const camera = new Camera(land)
	function pictures(count: number, input: {readonly toggle?: boolean} = {}) {
		forRange(0, count, nth => {
			camera.track.turn({toggle: input.toggle === true && nth === 0, wheel: 0, x: 0, y: 0})
			camera.track.choose(player, 1 / HZ)
			camera.step(1 / HZ, Option.some(player), {aspect: 466 / 678, calm: false, standing: []})
		})
		return camera.track.slot
	}
	pictures(1)
	return {camera, enemies, me, pictures}
}

it('goes on to the next one after him once whom he was locked to has fallen', () => {
	const seen = watching('first', () => [], {x: 0, y: 0, z: 3}, {x: 2, y: 0, z: 5})
	const first = seen.enemies[0]
	const next = seen.enemies[1]
	assert.isDefined(first)
	assert.isDefined(next)
	assert.strictEqual(seen.pictures(20, {toggle: true}), FRIENDS)
	next.foe = seen.me
	first.dead = true
	assert.strictEqual(seen.pictures(HZ * 0.4), -1)
	assert.strictEqual(seen.pictures(HZ * 0.2), Number.increment(FRIENDS))
	next.dead = true
	assert.strictEqual(seen.pictures(HZ), -1)
})

it('keeps the lock behind a trunk on who fights him close by, and lets go of who does not', () => {
	const trunk = makeBox({hx: 0.4, hz: 0.4, stand: false, x: 0, y0: 0, y1: 4, z: 1.5})
	const stands = MutableRef.make(Array.empty<Solid>())
	const seen = watching('first', () => stands.current, {x: 0, y: 0, z: 3})
	const enemy = seen.enemies[0]
	assert.isDefined(enemy)
	assert.strictEqual(seen.pictures(20, {toggle: true}), FRIENDS)
	enemy.foe = seen.me
	MutableRef.set(stands, [trunk])
	assert.strictEqual(seen.pictures(3 * HZ), FRIENDS)
	enemy.foe = enemy
	assert.strictEqual(seen.pictures(3 * HZ), -1)
})

it('locks on to a boss from the edge of its ground, and to a guard only from near by', () => {
	for (const row of [
		{name: 'sentinel', slot: FRIENDS},
		{name: 'first', slot: -1}
	] as const) {
		const seen = watching(row.name, () => [], {x: 0, y: 0, z: 26})
		assert.strictEqual(seen.pictures(5, {toggle: true}), row.slot)
	}
})

it('locks on to who stands before him with a wall right behind him, and to nobody beside him', () => {
	const wall = makeBox({hx: 6, hz: 0.5, stand: false, x: 0, y0: 0, y1: 6, z: -1})
	for (const row of [
		{slot: FRIENDS, x: 0, z: 2.6},
		{slot: -1, x: 2.6, z: 0}
	]) {
		const seen = watching('first', () => [wall], {x: row.x, y: 0, z: row.z})
		seen.pictures(HZ)
		assert.strictEqual(seen.pictures(5, {toggle: true}), row.slot)
	}
})

it('keeps both of them in the picture, from a few metres, with his back to a wall or in a corner', () => {
	const wall = makeBox({hx: 6, hz: 0.5, stand: false, x: 0, y0: 0, y1: 6, z: -0.9})
	const side = makeBox({hx: 0.5, hz: 6, stand: false, x: 0.9, y0: 0, y1: 6, z: 0})
	const stands = MutableRef.make(Array.empty<Solid>())
	for (const solids of [[wall], [wall, side]]) {
		MutableRef.set(stands, [])
		const seen = watching('first', () => stands.current, {x: 0, y: 0, z: 2.6})
		assert.strictEqual(seen.pictures(20, {toggle: true}), FRIENDS)
		MutableRef.set(stands, solids)
		seen.pictures(2 * HZ)
		assert.isAbove(seen.camera.view.eye.distance(seen.me.rig.chest.at), 3)
		assert.isTrue(seen.camera.view.seen(seen.me.rig.chest.at))
		assert.isTrue(Array.every(seen.enemies, enemy => seen.camera.view.seen(enemy.rig.chest.at)))
	}
})

it('comes down through a floor after him, and does not stay on it as on a hill', () => {
	const floor = makeBox({hx: 6, hz: 4, x: 0, y0: 3.1, y1: 3.4, z: -4})
	const seen = watching('first', () => [floor])
	forRange(0, 1.5 * HZ, step => {
		// Down a stair before the edge, then back under the floor.
		const t = step / HZ
		seen.me.place.put(0, larger(0, 3.4 - 3 * t), t < 0.5 ? 0 : -4 * (t - 0.5))
		seen.me.rig.chest.at.put(0, seen.me.place.y + 1.3, seen.me.place.z)
		seen.pictures(1)
	})
	assert.isBelow(seen.camera.view.eye.y, floor.y0)
	assert.isTrue(seen.camera.view.seen(seen.me.rig.chest.at))
})

it('keeps the stop and reverse reachable after a sprint regrip near the glass edge', () => {
	const touch = new Touch()
	touch.resize({high: 678, left: 0, low: 0, right: 0, top: 0, wide: 466})
	touch.down({at: 0, id: 1, still: false, x: 16, y: 510})
	touch.move({at: 100, id: 1, x: 126, y: 510})
	touch.tick(100)
	touch.up({at: 155, id: 1, x: 126, y: 510}, 'released')
	touch.down({at: 255, id: 2, still: false, x: 101, y: 510})
	touch.tick(255)
	assert.isAbove(touch.stick.x, 1.1)
	touch.move({at: 350, id: 2, x: 16, y: 510})
	touch.tick(350)
	assert.strictEqual(touch.stick.x, 0)
	touch.move({at: 400, id: 2, x: 0, y: 510})
	touch.tick(400)
	assert.isBelow(touch.stick.x, 0)
})

function insideHouse(sample: {readonly house: House; readonly site: Site}, fl: Floor) {
	const u = sample.site.frame.along(fl.at.x, fl.at.z)
	const v = sample.site.frame.up(fl.at.x, fl.at.z)
	return (
		Number.between(u, {maximum: sample.house.u + sample.house.width + 0.5, minimum: sample.house.u - 0.5}) &&
		Number.between(v, {maximum: sample.house.v + sample.house.depth + 0.5, minimum: sample.house.v - 2.5})
	)
}

function walkableHousePath(grid: ReturnType<typeof terrain>, sample: {readonly house: House; readonly site: Site}) {
	const bays = larger(2, Number.round(sample.house.width / 2.8, 0))
	const doorU = sample.house.u + (sample.house.door + 0.5) * (sample.house.width / bays)
	const gx = Number.round(sample.site.frame.east(doorU, sample.house.v - 1.5) * 2, 0)
	const gz = Number.round(sample.site.frame.south(doorU, sample.house.v - 1.5) * 2, 0)
	const start = pipe(
		Array.flatMap([-2, -1, 0, 1, 2], dx => Array.map([-2, -1, 0, 1, 2], dz => ({dx, dz}))),
		Array.flatMap(o => grid.floors(gx + o.dx, gz + o.dz)),
		Array.findFirst(fl => Math.abs(fl.at.y - sample.house.y) < 0.5),
		Option.getOrThrow
	)
	const initialQueue: readonly Floor[] = [start]
	const state = MutableRef.make({
		parent: HashMap.make([Equal.byReferenceUnsafe(start), Option.none<Floor>()]),
		queue: initialQueue
	})
	while (Array.isReadonlyArrayNonEmpty(state.current.queue)) {
		const [cur, ...rest] = state.current.queue
		const fresh = pipe(
			grid.passages(cur),
			Array.filter(p => p.kind === 0 && insideHouse(sample, p.floor)),
			Array.map(Struct.get('floor')),
			Array.filter(fl => !HashMap.has(state.current.parent, Equal.byReferenceUnsafe(fl)))
		)
		MutableRef.set(state, {
			parent: Array.reduce(fresh, state.current.parent, (map, fl) =>
				HashMap.set(map, Equal.byReferenceUnsafe(fl), Option.some(cur))
			),
			queue: Array.appendAll(rest, fresh)
		})
	}
	const parent = state.current.parent
	const highest = pipe(
		parent,
		HashMap.keys,
		Array.fromIterable,
		Array.reduce(start, (best, fl) => (fl.at.y > best.at.y + 0.1 ? fl : best))
	)
	const forward = Array.reverse(
		Array.unfold(Option.some<Floor>(highest), cur =>
			Option.map(cur, fl => [fl, Option.flatten(HashMap.get(parent, Equal.byReferenceUnsafe(fl)))])
		)
	)
	return [...forward, ...pipe(forward, Array.dropRight(1), Array.reverse)]
}

it('keeps the camera clear of walls, slabs and ceilings up and down generated buildings', () => {
	const country = new Country(Function.constant(1))
	const land = country.land(createTestLand())
	const grid = terrain(land, handlingOf({}).ground)
	const way = new Way()
	const cut = new Cut()
	const samples = pipe(
		Array.flatMap([-1, 0, 1], i =>
			Array.flatMap([-1, 0, 1], j => {
				const town = country.map.townAt(i * REALM + REALM * 0.5, j * REALM + REALM * 0.5)
				return Predicate.isUndefined(town) ? [] : town.wards
			})
		),
		Array.reduce(HashMap.empty<string, {readonly house: House; readonly site: Site}>(), (picked, site) => {
			if (HashMap.has(picked, site.options.style)) return picked
			return pipe(
				site.ward.houses,
				Array.findFirst(house => house.storeys >= 2),
				Option.match({onNone: () => picked, onSome: house => HashMap.set(picked, site.options.style, {house, site})})
			)
		}),
		HashMap.values,
		Array.fromIterable
	)
	assert.isAtLeast(samples.length, 2)
	for (const sample of samples) {
		const path = walkableHousePath(grid, sample)
		const a0 = Option.getOrThrow(Array.head(path))
		const a1 = Option.getOrThrow(Array.get(path, 1))
		const initYaw = Math.atan2(a1.at.x - a0.at.x, a1.at.z - a0.at.z)
		const game = new Game(land)
		game.join(0, Option.some({x: a0.at.x, y: a0.at.y, yaw: initYaw, z: a0.at.z}))
		const me = Option.getOrThrow(game.m.fighter(0))
		const player = {foe: (slot: number) => game.m.fighter(slot), land, me, untilRise: Infinity}
		const camera = new Camera(land)
		camera.face(initYaw)
		const prevTurn = MutableRef.make(Option.none<number>())
		const moved = {jumps: 0, total: 0, was: new Vec()}
		const segments = pipe(path, Array.dropRight(1), Array.zip(Array.drop(path, 1)))
		for (const pair of segments) {
			const [from, to] = pair
			const dist = Math.hypot(to.at.x - from.at.x, to.at.y - from.at.y, to.at.z - from.at.z)
			const steps = larger(1, Math.ceil(dist / (4 / HZ)))
			forRange(0, steps, i => {
				const t = i / steps
				const x = from.at.x + (to.at.x - from.at.x) * t
				const y = from.at.y + (to.at.y - from.at.y) * t
				const z = from.at.z + (to.at.z - from.at.z) * t
				me.place.put(x, y, z)
				me.velocity.put(
					((to.at.x - from.at.x) / dist) * 4,
					(to.at.y - from.at.y) / (steps / HZ),
					((to.at.z - from.at.z) / dist) * 4
				)
				me.rig.chest.at.put(x, y + 1.25, z)
				me.rig.head.at.put(x, y + 1.62, z)
				camera.track.turn({held: true, toggle: false, wheel: 0, x: 2.2 / (HZ * 0.0072), y: 0})
				camera.step(1 / HZ, Option.some(player), {aspect: 466 / 678, calm: false, standing: []})
				const turn = bearing(camera.view.yaw - camera.track.yaw)
				Option.map(prevTurn.current, was => {
					assert.isBelow(Math.abs(bearing(turn - was)), 15 * RAD)
				})
				MutableRef.set(prevTurn, Option.some(turn))
				const blockers = Array.filter(
					land.near(camera.view.eye.x, camera.view.eye.z, 5),
					s => large(s) && s.name !== 'rail'
				)
				for (const s of blockers) {
					assert.isAtLeast(s.gap(camera.view.eye.x, camera.view.eye.y, camera.view.eye.z, way).d, 0.22)
					assert.isFalse(
						cut.through(s, me.rig.head.at, camera.view.eye) && cut.through(s, me.rig.chest.at, camera.view.eye)
					)
				}
				// With no room at all the lens is at his hood, and he is drawn open.
				assert.isTrue(
					camera.view.seen(me.rig.chest.at) ||
						camera.view.seen(me.rig.head.at) ||
						camera.view.eye.distance(me.rig.chest.at) < 0.7
				)
				const eye: Vec = camera.view.eye
				const yaw: number = camera.track.yaw
				const [dx, dz] = [eye.x - x, eye.z - z]
				const offset = new Vec(
					dx * Math.cos(yaw) - dz * Math.sin(yaw),
					eye.y - y,
					dx * Math.sin(yaw) + dz * Math.cos(yaw)
				)
				moved.total += 1
				if (moved.total > 20 && offset.distance(moved.was) > 0.5) moved.jumps += 1
				moved.was.set(offset)
			})
		}
		assert.isBelow(moved.jumps / moved.total, 0.003)
	}
})

// Everything in the world lies at one point of this glass.
class PointLens extends Lens {
	private readonly point: Seen
	constructor(size: Edges, point: Seen) {
		super({...size, corner: size.top}, new Float32Array(16))
		this.point = point
	}
	override project() {
		return this.point
	}
}

function verifyTouchLayout(size: Edges, options: {readonly leftHand: boolean}) {
	const zones = zonesOf(size, options)
	const innerW = size.wide - size.left - size.right
	const bottom = size.high - size.low
	const restY = zones.fight.y0 - 24
	const restX = options.leftHand ? size.left + innerW * 0.25 : size.wide - size.right - innerW * 0.25
	const cam = new Touch()
	cam.resize(size)
	cam.down({at: 0, id: 1, still: false, x: restX, y: restY})
	cam.move({at: 40, id: 1, x: restX + 40, y: restY})
	cam.tick(40)
	assert.isTrue(cam.view.turning)
	assert.strictEqual(cam.glass.hear().length, 0)
	cam.up({at: 80, id: 1, x: restX + 40, y: restY}, 'released')
	assert.strictEqual(cam.glass.hear().length, 0)

	const midX = size.left + innerW * 0.5
	const lowCam = new Touch()
	lowCam.resize(size)
	lowCam.down({at: 0, id: 2, still: false, x: midX, y: bottom - 40})
	lowCam.move({at: 40, id: 2, x: midX + 36, y: bottom - 40})
	lowCam.tick(40)
	assert.isTrue(lowCam.view.turning)
	assert.strictEqual(lowCam.glass.hear().length, 0)

	const fx = (zones.fight.x0 + zones.fight.x1) / 2
	const fy = (zones.fight.y0 + zones.fight.y1) / 2
	const tap = new Touch()
	tap.resize(size)
	tap.down({at: 0, id: 3, still: false, x: fx, y: fy})
	tap.up({at: 70, id: 3, x: fx, y: fy}, 'released')
	assert.isTrue(Array.some(tap.glass.hear(), said => said.word === Word.Cut))

	const flick = new Touch()
	flick.resize(size)
	flick.down({at: 0, id: 4, still: false, x: fx, y: fy})
	flick.move({at: 30, id: 4, x: fx, y: fy - 42})
	flick.tick(30)
	assert.isTrue(Array.some(flick.glass.hear(), said => said.word === Word.Parry))

	// Hook button stays clear above the fight patch, and hook targets stay clear above the walk patch.
	const grab = new Grab(() => size)
	assert.isAtMost(grab.place.y + 64, zones.fight.y0)
	const lens = new PointLens(size, {far: 10, x: (zones.walk.x0 + zones.walk.x1) / 2, y: zones.walk.y0})
	assert.isFalse(isClear(lens, new Vec(), {kept: true, quiet: false}))
}

it('starts camera drags at resting thumb height while keeping corner attacks reliable across phone sizes', () => {
	const sizes = [
		{high: 678, left: 0, low: 21, right: 0, top: 54, wide: 466},
		{high: 678, left: 0, low: 21, right: 0, top: 54, wide: 382},
		{high: 466, left: 54, low: 21, right: 54, top: 0, wide: 678},
		{high: 951, left: 0, low: 21, right: 0, top: 24, wide: 669},
		{high: 669, left: 24, low: 21, right: 24, top: 0, wide: 951}
	] as const
	const cases = Array.flatMap([false, true], leftHand => Array.map(sizes, size => ({leftHand, size})))
	const was = hand.left
	try {
		for (const row of cases) {
			hand.left = row.leftHand
			verifyTouchLayout(row.size, {leftHand: row.leftHand})
		}
		assert.strictEqual(cases.length, 10)
	} finally {
		hand.left = was
	}
})
