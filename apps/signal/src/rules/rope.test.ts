import {assert, describe, it} from '@effect/vitest'

import {Array, Function, Number, Option, Struct, pipe} from 'effect'

import {Commands, LET_IN} from './commands.ts'
import {exactHypot} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {Game} from './game.ts'
import {Offers, codeOf, holdAt, holdsNear, isOpen} from './holds.ts'
import {HERO_KIND} from './kinds.ts'
import type {Land} from './land.ts'
import {forRange} from './math.ts'
import {ROPE} from './passage.ts'
import {makeBox, makePost} from './solid.ts'
import type {Solid} from './solid.ts'
import {Vec} from './vector.ts'
import {ActorInput, FRIENDS, HZ, RUN, Word, lateOf} from './wire.ts'

import {createTestLand} from '#test/land.ts'
import {holdBy, standing} from '#test/rope.ts'

function plain(solids: readonly Solid[]) {
	return {...createTestLand(), ground: Function.constant(0), roof: Function.constant(Infinity), ...standing(solids)}
}

function oak(x: number, z: number, high = 9) {
	return makePost({name: 'oak', r: 0.3, x, y0: 0, y1: high, z})
}

// The floor of a plain with a pool across it.
function bed(_: number, z: number) {
	return Number.between(z, {maximum: 30, minimum: 10}) ? -2 : 0
}

// Alone on a plain with what stands there, the stick always forward.
class Alone {
	readonly game: Game
	private readonly input = new ActorInput()
	readonly me: Fighter

	constructor(solids: readonly Solid[] = [], more: Partial<Land> = {}) {
		this.game = new Game({...plain(solids), ...more})
		this.game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
		this.game.m.manner = 'still'
		this.me = Option.getOrThrow(this.game.m.fighter(0))
	}

	get speed() {
		return exactHypot(this.me.velocity.x, this.me.vy, this.me.velocity.z)
	}

	ask(word: number, more: {readonly late?: number; readonly who?: number} = {}) {
		this.input.word = word
		this.input.who = more.who ?? -1
		// As the wire has it: four milliseconds a unit.
		this.input.held = (more.late ?? 0) * 4
		this.run(1)
	}

	run(steps: number) {
		forRange(0, steps, () => {
			this.input.z = RUN
			this.game.step([this.input])
			this.input.clear()
		})
	}

	runs(goesOn: () => boolean) {
		forRange(0, 3 * HZ, () => {
			if (goesOn()) this.run(1)
		})
	}

	catches(at: Vec, within: number) {
		this.ask(Word.Bite, {who: Option.getOrThrow(holdBy(this.game, 0, at, within))})
		this.runs(() => !this.me.hook.swings)
		assert.isTrue(this.me.hook.swings)
	}

	// Until the rope sets him down. How many steps that took.
	hangs() {
		const from = this.game.m.tick
		this.runs(() => this.me.hook.swings)
		return this.game.m.tick - from
	}

	// Past the hold and up, at that share of his speed.
	rises() {
		this.runs(() => !this.me.hook.rope.ripe || this.me.vy / this.speed < 0.4 || this.me.place.z < this.me.hook.at.z)
	}

	get state() {
		const page = new Float64Array(this.game.size)
		this.game.save(page)
		return page
	}
}

function crown(tree: Solid) {
	return new Vec(tree.centre.x, tree.y1 * 0.84, tree.centre.z)
}

// On a tree he has run up to.
function caught(trees: readonly [Solid, ...Solid[]]) {
	const one = new Alone(trees)
	one.run(HZ)
	one.catches(crown(trees[0]), 3)
	return one
}

const TREE = oak(2.2, 20)
const NEXT = oak(-2.2, 42)

describe('a swing', () => {
	it('throws him on faster than he came if he lets go on his way up, and not if he hangs on', () => {
		const clean = caught([TREE])
		clean.rises()
		clean.ask(Word.Loose)
		assert.isFalse(clean.me.hook.swings)
		assert.isAbove(clean.speed, HERO_KIND.handling.run.sprint * 1.3)
		// He hangs on until he is at the top of it.
		const late = caught([TREE])
		late.rises()
		late.runs(() => late.me.vy > 0)
		late.ask(Word.Loose)
		assert.isBelow(late.speed, clean.speed * 0.8)
	})

	it('carries the speed of one into the next', () => {
		const one = caught([TREE, NEXT])
		one.rises()
		one.ask(Word.Loose)
		const first: number = one.speed
		one.runs(() => Option.isNone(holdBy(one.game, 0, crown(NEXT), 3)))
		one.catches(crown(NEXT), 3)
		one.rises()
		one.ask(Word.Loose)
		assert.isAbove(one.speed, first * 1.05)
	})

	it('skims the water a low swing comes down to, and never goes under it', () => {
		const one = new Alone([TREE], {floor: bed, ground: bed, water: Function.flow(bed, y => (y < 0 ? -0.1 : -Infinity))})
		one.run(HZ / 2)
		one.catches(crown(TREE), 3)
		const low = {y: Infinity}
		forRange(0, 3 * HZ, () => {
			one.run(1)
			if (one.me.hook.swings) low.y = Number.min(low.y, one.me.place.y + one.me.alt)
		})
		assert.closeTo(low.y, -0.1, 0.01)
	})

	it('goes round a heavy enemy and past him, never into him', () => {
		const one = new Alone()
		one.game.join(FRIENDS, Option.some({x: 0, y: 0, yaw: Math.PI, z: 9}))
		const foe = Option.getOrThrow(one.game.m.fighter(FRIENDS))
		one.ask(Word.Hook, {who: FRIENDS})
		forRange(0, HZ, () => {
			one.run(1)
			assert.isAbove(one.me.place.distance(foe.place), 0.9)
		})
		assert.isAbove(one.me.place.z, 9)
	})

	it.each([2, 12, 24])('ends where he let go although that is heard %i steps late', late => {
		const [page, server] = [caught([TREE]), caught([TREE])]
		page.rises()
		server.rises()
		page.ask(Word.Loose)
		page.run(late)
		server.run(late)
		server.ask(Word.Loose, {late})
		assert.isBelow(page.me.place.distance(server.me.place), 1e-6)
		assert.closeTo(page.me.alt, server.me.alt, 1e-6)
		assert.closeTo(page.me.vy, server.me.vy, 1e-6)
	})

	it('flies on from where he let go although the rope has set him down since', () => {
		const low = [oak(0, 20, 3.5)] as const
		const [first, page, server] = [caught(low), caught(low), caught(low)]
		const steps = first.hangs()
		for (const one of [page, server]) one.run(steps - 6)
		page.ask(Word.Loose)
		page.run(24)
		server.run(24)
		assert.isFalse(server.me.hook.swings)
		server.ask(Word.Loose, {late: 24})
		assert.isBelow(page.me.place.distance(server.me.place), 0.05)
		// Once he stands, a word about a rope that is long gone moves nobody.
		server.run(40)
		const stands: number = server.me.place.z
		server.ask(Word.Loose, {late: 2})
		assert.isBelow(Math.abs(server.me.place.z - stands), 0.2)
	})

	it.each([Word.Jump, Word.Dodge, Word.Cut])('takes back nothing he has done since the rope set him down: %i', word => {
		const one = caught([oak(0, 20, 3.5)])
		one.hangs()
		one.ask(word)
		const does: string = one.me.act.name
		one.ask(Word.Loose, {late: 6})
		assert.strictEqual(one.me.act.name, does)
	})

	it.each([Word.Loose, Word.Jump])('hears that he let go however late, and how late, but no other word: %i', word => {
		const [phone, host] = [new Commands(), new Commands()]
		const asked = new ActorInput()
		asked.word = word
		phone.put(1, {gesture: asked.gesture, stick: 0})
		const late = LET_IN + 8
		host.hear(phone.packet(1), Number.increment(late), late)
		const got = new ActorInput()
		host.carry(Number.increment(late))
		host.get(Number.increment(late), got)
		assert.strictEqual(got.word, word === Word.Loose ? word : Word.None)
		assert.strictEqual(lateOf(got.held), word === Word.Loose ? late : 0)
	})

	it('goes on as it was from a copy taken in the middle of it', () => {
		const one = caught([TREE])
		one.run(20)
		const two = new Alone([TREE])
		assert.isTrue(two.game.load(one.state))
		for (const each of [one, two]) {
			each.run(20)
			each.ask(Word.Loose, {late: 10})
			each.run(40)
		}
		assert.deepStrictEqual(one.state, two.state)
	})

	it('takes him from a still rope up onto the roof whose edge he hangs on', () => {
		const one = new Alone([makeBox({hx: 4, hz: 4, x: 0, y0: 0, y1: 6, z: 20})])
		one.run(HZ / 2)
		one.catches(new Vec(0, 5.9, 15.9), 2)
		one.runs(() => one.me.alt < 1.5)
		one.ask(Word.Jump)
		one.runs(() => one.me.alt > 0)
		assert.closeTo(one.me.place.y, 6, 0.01)
	})
})

describe('holds of the land', () => {
	const front = [
		makeBox({hx: 5, hz: 0.3, x: 0, y0: 0, y1: 4, z: 12}),
		makeBox({hx: 5, hz: 0.3, x: 0, y0: 4, y1: 8, z: 12})
	]

	it('has one at the top of a wall and none at a joint in it', () => {
		const land = plain(front)
		const open = pipe(
			holdsNear(land, new Vec(), ROPE.hold),
			Array.filter(hold => isOpen(land, hold)),
			Array.map(hold => Number.round(hold.at.y, 0))
		)
		assert.deepStrictEqual(Array.dedupe(open), [8])
	})

	it('offers the same ones a few at a time as all at once', () => {
		const land = plain([oak(6, 9), ...front])
		const offers = new Offers(land)
		const [from, reach] = [new Vec(), ROPE.hold]
		offers.look(from, {most: 1, reach})
		assert.isTrue(offers.lacks)
		forRange(0, 300, () => {
			if (offers.lacks) offers.look(from, {most: 1, reach})
		})
		const codes = Array.map(holdsNear(land, from, reach), hold => codeOf(hold.at))
		assert.isNotEmpty(codes)
		assert.sameMembers(Array.map(offers.all, Struct.get('code')), codes)
	})

	it('finds the one that was meant from wherever he has come to, and none that is not there', () => {
		const land = plain([oak(500, -700), ...front])
		const from = new Vec(495, 0, -708)
		const holds = Array.filter(holdsNear(land, from, ROPE.hold), hold => isOpen(land, hold))
		assert.isNotEmpty(holds)
		for (const hold of holds) {
			for (const place of [from, new Vec(510, 3, -690)]) {
				const found = Option.getOrThrow(holdAt(land, place, codeOf(hold.at)))
				assert.isBelow(found.at.distance(hold.at), 0.3)
			}
		}
		assert.isTrue(Option.isNone(holdAt(land, from, codeOf(new Vec(495, 12, -708)))))
	})

	it('is out of reach beyond a rope’s length and behind a wall', () => {
		const wall = makeBox({hx: 9, hz: 0.1, stand: false, x: 0, y0: 0, y1: 12, z: 6})
		const top = new Vec(0, 7.5, 14)
		assert.isTrue(Option.isSome(holdBy(new Alone([oak(0, 14)]).game, 0, top, 3)))
		assert.isTrue(Option.isNone(holdBy(new Alone([oak(0, 14), wall]).game, 0, top, 3)))
		const far = new Alone([oak(0, 24)])
		const code = codeOf(new Vec(1.08, 7.56, 22.13))
		assert.isTrue(Option.isSome(holdAt(far.game.land, new Vec(), code)))
		assert.isTrue(Option.isNone(far.me.hook.finds(code)))
	})
})
