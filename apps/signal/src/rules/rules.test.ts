import {assert, describe, it} from '@effect/vitest'

import {Array, Function, Number, Option, Predicate, Struct} from 'effect'

import {
	exactAcos,
	exactAsin,
	exactAtan,
	exactAtan2,
	exactCos,
	exactExp,
	exactHypot,
	exactLog,
	exactPow,
	exactSin,
	exactTan,
	exactTanh
} from './exact.ts'
import {Journal, Replica} from './journal.ts'
import {BODY_RADIUS, createTestLand, distanceToSolid} from './land.ts'
import type {PostSolid} from './land.ts'
import {forRange} from './math.ts'
import {Phone} from './phone.ts'
import {AID, Game, StandInMany, emptySimEvent, makeActorView} from './simulation.ts'
import type {ActorView, SimEvent, Simulation} from './simulation.ts'
import {ACTORS, ENEMIES, FRIENDS, Tape, Word, decodeFrame, emptyMark, encodeFrame, makeInputs} from './wire.ts'

// Minimal contract fixture matching lab/net/check.mjs to prove exact aid/wipe/checkpoint rules.
class FixtureSim implements Simulation {
	action: Option.Option<(slot: number, word: number) => void> = Option.none()
	readonly bodies: readonly ActorView[]
	readonly events = {head: 0, list: [emptySimEvent(), emptySimEvent()]}
	readonly input = makeInputs()
	// oxlint-disable-next-line @deslop/lint/no-native-method-call -- TypedArray.fill is not Array.fill.
	readonly lock = new Int16Array(FRIENDS).fill(-1)
	readonly names = ['', 'cut'] as const
	notice = 0
	readonly on = new Uint8Array(ACTORS)
	readonly pose = Option.none()
	readonly size = Number.increment(ACTORS * 7)
	tick = 0

	constructor() {
		this.bodies = Array.makeBy(ACTORS, makeActorView)
	}

	record() {
		return Array.isReadonlyArrayNonEmpty(this.bodies) ? makeActorView() : makeActorView()
	}

	join(slot: number, at: {readonly x: number; readonly yaw: number; readonly z: number}) {
		const b = this.bodies[slot]
		if (Predicate.isUndefined(b)) return
		b.on = true
		b.hp = 100
		b.full = 100
		b.dead = false
		b.down = false
		b.immune = 0
		b.x = at.x
		b.y = 0
		b.z = at.z
		b.yaw = at.yaw
		this.on[slot] = 1
	}

	leave(slot: number) {
		this.on[slot] = 0
	}

	view(slot: number, out: ActorView) {
		const b = this.bodies[slot]
		if (Predicate.isUndefined(b)) return
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.on = this.on[slot] === 1
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.x = b.x
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.y = b.y
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.z = b.z
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.yaw = b.yaw
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.hp = b.hp
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.full = b.full
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.dead = b.hp <= 0
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.down = b.hp <= 0
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.immune = b.immune
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.move = b.move
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.vx = b.vx
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.vz = b.vz
		// oxlint-disable-next-line eslint/no-param-reassign -- Zero-allocation Simulation.view contract writes into caller record.
		out.t = b.t
	}

	hear(slot: number, word: number) {
		Option.map(this.action, fn => {
			fn(slot, word)
		})
	}

	step() {
		this.tick = Number.increment(this.tick)
		for (const b of this.bodies) {
			if (b.immune > 0) b.immune = Number.decrement(b.immune)
		}
	}

	raise(
		slot: number,
		hp: number,
		at: Option.Option<{readonly x: number; readonly yaw: number; readonly z: number}>,
		immune: number
	) {
		const b = this.bodies[slot]
		if (Predicate.isUndefined(b)) return
		b.hp = hp
		b.dead = false
		b.down = false
		b.immune = immune
		Option.map(at, spot => {
			b.x = spot.x
			b.z = spot.z
			b.yaw = spot.yaw
		})
	}

	save(buf: Float64Array) {
		buf.set([this.tick], 0)
		forRange(0, ACTORS, i => {
			const b = this.bodies[i]
			if (Predicate.isUndefined(b)) return
			buf.set([this.on[i] ?? 0, b.x, b.y, b.z, b.yaw, b.hp, b.immune], Number.increment(i * 7))
		})
	}

	load(buf: Float64Array) {
		this.tick = buf[0] ?? 0
		forRange(0, ACTORS, i => {
			const b = this.bodies[i]
			if (Predicate.isUndefined(b)) return
			const k = Number.increment(i * 7)
			this.on[i] = buf[k] ?? 0
			b.x = buf[Number.increment(k)] ?? 0
			b.y = buf[k + 2] ?? 0
			b.z = buf[k + 3] ?? 0
			b.yaw = buf[k + 4] ?? 0
			b.hp = buf[k + 5] ?? 100
			b.immune = buf[k + 6] ?? 0
		})
	}
}

describe('land contract', () => {
	it('reports exact ground elevations, stairs, ledges, drops and solid clearances', () => {
		const land = createTestLand()
		assert.strictEqual(land.floor(0, 0, 0), 0)
		assert.isAbove(land.floor(0, 12, 2), 1)
		assert.isAbove(land.floor(0, 22, 4), land.floor(0, 20, 4))
		assert.strictEqual(land.floor(0, 100, 0), -Infinity)

		const solids = land.near(0, 4, 4)
		assert.isTrue(Array.isReadonlyArrayNonEmpty(solids))
		const post = Array.findFirst(land.near(4.4, 2, 1), (solid): solid is PostSolid => Predicate.isTagged(solid, 'Post'))
		assert.isTrue(Option.isSome(post))
		Option.map(post, found => {
			const hit = distanceToSolid(found, 4.4 + 0.5, 1, 2)
			assert.closeTo(hit.d, 0.5 - 0.16, 1e-4)
			assert.closeTo(hit.x, 1, 1e-4)
		})
		assert.strictEqual(BODY_RADIUS, 0.34)
	})
})

describe('game aid, wipe and checkpoint rules', () => {
	it('handles 9+4 actors, interrupted lift, 180/72/2400/240 timers and exact save/load', () => {
		const land = createTestLand()
		const inputs = makeInputs()
		const fixture = new FixtureSim()
		const game = new Game(() => fixture, land)
		game.start(9)
		assert.strictEqual(Array.countBy(game.v, Struct.get('on')), 9 + ENEMIES)

		function step(target: Game, count: number) {
			forRange(0, count, () => {
				target.step(inputs)
			})
		}

		forRange(2, FRIENDS, slot => {
			if (game.m.on[slot] === 1) game.leave(slot)
		})
		const down = fixture.bodies[0]
		const friend = fixture.bodies[1]
		assert.isDefined(down)
		assert.isDefined(friend)
		if (Predicate.isUndefined(down) || Predicate.isUndefined(friend)) return

		friend.x = Number.increment(down.x)
		friend.z = down.z
		down.hp = 0
		step(game, 175)
		assert.strictEqual(game.held[0], 175)

		const friendInput = inputs[1]
		if (Predicate.isNotUndefined(friendInput)) {
			friendInput.word = Word.Cut
			step(game, 1)
			friendInput.word = Word.None
		}
		assert.strictEqual(game.held[0], 0)

		step(game, 160)
		fixture.action = Option.some(() => {
			const idx = fixture.events.head % fixture.events.list.length
			const ev: SimEvent = {
				at: Option.none(),
				atTick: Option.none(),
				harm: 2,
				m: '',
				n: 'hit',
				rate: Option.none(),
				source: FRIENDS,
				start: Option.none(),
				target: 1,
				tick: fixture.tick
			}
			fixture.events.list[idx] = ev
			fixture.events.head = Number.increment(fixture.events.head)
		})
		if (Predicate.isNotUndefined(friendInput)) {
			friendInput.word = Word.Touch
			step(game, 1)
			friendInput.word = Word.None
		}
		fixture.action = Option.none()
		assert.strictEqual(game.held[0], 0)

		step(game, 179)
		assert.strictEqual(down.hp, 0)
		const buf = new Float64Array(game.size)
		game.save(buf)
		const copySim = new FixtureSim()
		const copy = new Game(() => copySim, land)
		assert.isTrue(copy.load(buf))
		step(game, 1)
		step(copy, 1)
		for (const g of [game, copy]) {
			assert.strictEqual(g.v[0]?.hp, 100 * AID.fraction)
			assert.strictEqual(g.v[0]?.immune, AID.immune)
		}

		step(game, AID.immune)
		assert.strictEqual(down.immune, 0)

		const fallenAt = {x: down.x, z: down.z}
		down.hp = 0
		friend.x += 5
		step(game, Number.decrement(AID.wait))
		assert.strictEqual(down.hp, 0)
		step(game, 1)
		assert.strictEqual(down.hp, 40)
		const moved = Math.hypot(fallenAt.x - down.x, fallenAt.z - down.z)
		assert.isAtLeast(moved, AID.min - 0.01)
		assert.isAtMost(moved, AID.max + 0.01)

		const enemy = fixture.bodies[FRIENDS]
		assert.isDefined(enemy)
		if (Predicate.isUndefined(enemy)) return
		down.hp = 0
		friend.hp = 0
		enemy.hp = 11
		step(game, Number.decrement(AID.wipe))
		assert.strictEqual(down.hp, 0)
		step(game, 1)
		assert.strictEqual(down.hp, 40)
		assert.strictEqual(friend.hp, 40)
		assert.strictEqual(game.v[FRIENDS]?.hp, 100)

		game.leave(1)
		down.hp = 0
		step(game, AID.wipe)
		assert.strictEqual(down.hp, 40)
	})
})

describe('wire, tape, journal and phone prediction', () => {
	it('deduplicates and counts refused late defences, filters by 32 m and preserves float32 elevation', () => {
		const land = createTestLand()
		const game = new Game(options => new StandInMany(options), land)
		game.join(0, Option.some({x: 0, yaw: 0, z: 0}))
		game.join(1, Option.some({x: 120, yaw: 0, z: 0}))
		const v0 = game.v[0]
		assert.isDefined(v0)
		if (Predicate.isNotUndefined(v0)) {
			v0.y = 142.75
			v0.rate = 1.25
		}

		const encoded = encodeFrame({
			clock: 5000,
			events: [],
			first: 0,
			slot: 0,
			source: {held: game.held, helper: game.helper, names: game.m.names, tick: game.m.tick, views: game.v}
		})
		assert.strictEqual(encoded.byteLength, 16 + 26)
		const marks = Array.makeBy(ACTORS, emptyMark)
		const decoded = decodeFrame(encoded, marks, Function.constUndefined)
		assert.isTrue(Option.isSome(decoded))
		const mark0 = marks[0]
		const mark1 = marks[1]
		assert.isDefined(mark0)
		assert.isDefined(mark1)
		if (Predicate.isNotUndefined(mark0) && Predicate.isNotUndefined(mark1)) {
			assert.isTrue(mark0.on)
			assert.isFalse(mark1.on)
			assert.closeTo(mark0.y, 142.75, 1e-4)
			assert.closeTo(mark0.rate, 1.25, 1e-2)
		}

		const sender = new Tape()
		const receiver = new Tape()
		const inputs = makeInputs()
		forRange(1, 13, tick => {
			const inp = inputs[0]
			if (Predicate.isNotUndefined(inp)) {
				inp.word = tick === 4 ? Word.Parry : Word.None
				sender.put(tick, inp)
			}
		})
		assert.isTrue(Option.contains(receiver.hear(sender.packet(6), 6, 5), true))
		assert.strictEqual(receiver.refused, 1)
		assert.isTrue(Option.contains(receiver.hear(sender.packet(6), 6, 5), false))
		assert.strictEqual(receiver.refused, 1)
		assert.isTrue(Option.contains(receiver.hear(sender.packet(12), 12, 5), true))
		assert.isTrue(Option.contains(receiver.hear(sender.packet(9), 12, 5), false))
	})

	it('keeps local prediction smooth without jumps over 10 cm and matches journal replay', () => {
		const server = new Game(options => new StandInMany(options), createTestLand())
		server.start(2)
		const seed = new Float64Array(server.size)
		server.save(seed)

		const phone = new Phone(() => new Game(options => new StandInMany(options), createTestLand()), 0, seed)
		const journal = new Journal()
		const replica = new Replica(new Game(options => new StandInMany(options), createTestLand()))
		replica.g.load(seed)
		const tape0 = new Tape()
		const tape1 = new Tape()
		const control = makeInputs()

		forRange(1, 121, tick => {
			const i0 = control[0]
			const i1 = control[1]
			if (Predicate.isNotUndefined(i0)) {
				i0.x = 0.2
				i0.z = 0.8
				i0.word = tick === 40 ? Word.Dodge : Word.None
				i0.way = 0.3
				tape0.put(tick, i0)
				phone.advance(tick, i0)
				tape0.get(tick, i0)
			}
			if (Predicate.isNotUndefined(i1)) {
				i1.x = -0.3
				i1.z = 0.5
				tape1.put(tick, i1)
				tape1.get(tick, i1)
			}
			journal.begin(tick)
			journal.add(0, tick, tape0)
			journal.add(1, tick, tape1)
			server.step(control)
			if (tick % 3 === 0) {
				const pkt = journal.packet(server, 0, 0)
				replica.apply(pkt)
				phone.receive(pkt)
				journal.clear()
			}
		})

		assert.closeTo(replica.g.v[0]?.x ?? 0, server.v[0]?.x ?? 0, 1e-6)
		assert.closeTo(replica.g.v[0]?.z ?? 0, server.v[0]?.z ?? 0, 1e-6)
		assert.strictEqual(phone.jumps[0], 0)
		assert.isAtMost(phone.peak[0], 0.1)

		// Maintenance realign preserves local tick while incrementing alignments.
		server.save(seed)
		const tickBefore: number = phone.now
		phone.realign(seed)
		assert.strictEqual(phone.now, tickBefore)
		assert.strictEqual(phone.alignments, 1)
		server.origin = 12
		assert.closeTo(server.seconds(120), 13, 1e-9)
	})

	it('matches host transcendentals within ulp bounds with portable deterministic exact math', () => {
		for (const x of [-5.2, -1.23456, -0.3, 0, 0.3, 1.23456, 5.2, 100.5]) {
			assert.closeTo(exactSin(x), Math.sin(x), 1e-12)
			assert.closeTo(exactCos(x), Math.cos(x), 1e-12)
			assert.closeTo(exactTan(x), Math.tan(x), 1e-11)
			assert.closeTo(exactAtan(x), Math.atan(x), 1e-12)
			assert.closeTo(exactExp(x * 0.1), Math.exp(x * 0.1), 1e-12)
			assert.closeTo(exactTanh(x), Math.tanh(x), 1e-12)
		}
		assert.closeTo(exactAtan2(-0.7, -1.3), Math.atan2(-0.7, -1.3), 1e-12)
		assert.closeTo(exactAsin(0.45), Math.asin(0.45), 1e-12)
		assert.closeTo(exactAcos(0.45), Math.acos(0.45), 1e-12)
		assert.closeTo(exactLog(2.75), Math.log(2.75), 1e-12)
		assert.closeTo(exactPow(2.5, 3), 15.625, 1e-12)
		assert.closeTo(exactPow(2.5, 1.5), 2.5 ** 1.5, 1e-12)
		assert.closeTo(exactHypot(3, 4, 12), 13, 1e-12)
	})
})
