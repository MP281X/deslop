import {assert, describe, it} from '@effect/vitest'

import {Array, Function, MutableHashMap, Number, Option, Predicate, Struct, pipe} from 'effect'

import {Commands} from './commands.ts'
import {Country} from './country.ts'
import {
	exactAcos,
	exactAsin,
	exactAtan2,
	exactCos,
	exactExp,
	exactHypot,
	exactLog,
	exactPow,
	exactSin,
	exactTan
} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {Mark, writeFrame} from './frame.ts'
import {AID, Game} from './game.ts'
import type {Handling} from './handling.ts'
import {Journal} from './journal.ts'
import {ENEMY_KINDS, HERO_KIND, moveOf} from './kinds.ts'
import {BODY_RADIUS} from './land.ts'
import {forRange, larger} from './math.ts'
import {Phone} from './phone.ts'
import {Pilot} from './pilot.ts'
import {Puppet, lifeOf} from './puppet.ts'
import {SETTLEMENTS} from './settlements.ts'
import {Sight} from './sight.ts'
import {Way, makeBox} from './solid.ts'
import type {Solid} from './solid.ts'
import {Tape} from './tape.ts'
import {ACTORS, ActorInput, ENEMIES, FRIENDS, HZ, RUN, Word, makeInputs} from './wire.ts'

import {createTestLand, testEncounter} from '#test/land.ts'

// Steps from the start of a dash to the next one's.
const PAUSE = HERO_KIND.handling.dash.pause * HZ

// Steps of a stair, up ahead.
function stair(_: number, z: number) {
	return larger(0, Math.floor((z - 6) / 0.4)) * 0.16
}

// Two friends a step apart on flat ground, and nobody else.
function twoFriends() {
	const game = new Game(createTestLand())
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
	game.join(1, Option.some({x: 1, y: 0, yaw: 0, z: 0}))
	return game
}

function colours(game: Game) {
	return Array.map(game.friends, Struct.get('colour'))
}

function gestureOf(word: number) {
	const input = new ActorInput()
	input.word = word
	return input.gesture
}

function fell(game: Game, slot: number) {
	const fighter = Option.getOrThrow(game.m.fighter(slot))
	fighter.hp = 0
	fighter.dead = true
}

function wait(game: Game, steps: number, asked: readonly ActorInput[] = makeInputs()) {
	forRange(0, steps, () => {
		game.step(asked)
	})
}

// One on open ground, and when his dashes begin.
class Dasher {
	readonly begun = Array.empty<number>()
	readonly game = new Game({
		...createTestLand(),
		floor: Function.constant(0),
		ground: Function.constant(0),
		near: () => []
	})
	readonly input = new ActorInput()
	readonly me: Fighter
	private tick = 0

	constructor() {
		this.game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
		this.me = Option.getOrThrow(this.game.m.fighter(0))
	}

	// The same word in every step.
	ask(word: number, steps = 1) {
		forRange(0, steps, () => {
			const before = this.me.pause
			this.input.word = word
			this.game.step([this.input])
			this.tick = Number.increment(this.tick)
			if (this.me.pause > before) this.begun[this.begun.length] = this.tick
		})
	}

	// An enemy strikes, and he dashes back or into it so many seconds before the edge comes.
	meets(options: {
		readonly again?: boolean
		readonly before: number
		readonly into: boolean
		readonly kind?: number
		readonly move?: string
	}) {
		this.game.join(FRIENDS, Option.some({x: 0, y: 0, yaw: Math.PI, z: 2.2}), {
			ground: 0,
			kind: options.kind ?? 0,
			nth: 0
		})
		const foe = Option.getOrThrow(this.game.m.fighter(FRIENDS))
		foe.tear.lies = Math.PI
		foe.strike(options.move ?? 'sweep')
		while (foe.act.t < foe.act.def.touch - options.before) this.ask(Word.None)
		this.input.way = options.into ? 0 : Math.PI
		this.ask(Word.Dodge)
		while (foe.act.t < foe.act.def.bite[1] + 0.1) {
			this.ask(options.again === true && this.me.pause === 0 ? Word.Dodge : Word.None)
		}
	}
}

describe('land contract', () => {
	it('lets a fighter wade onto a submerged bank and holds him at the edge of deep water, but rescues him from a leap into it', () => {
		const game = new Game({...createTestLand(), floor: (x: number) => 0.3 - x * 0.24, water: Function.constant(0)})
		game.join(0, Option.some({x: 0, y: 0.3, yaw: 0, z: 0}))
		const input = new ActorInput()
		input.x = 1
		input.lock = -1
		const me = Option.getOrThrow(game.m.fighter(0))
		const start: number = me.ground.returned
		wait(game, HZ / 2, [input])
		assert.isBelow(me.place.y, 0)
		assert.strictEqual(me.ground.returned, start)
		wait(game, HZ, [input])
		assert.strictEqual(me.ground.returned, start)
		assert.closeTo(me.place.y, -me.ground.feel.wade, 0.1)
		me.place.x += 2
		wait(game, HZ, [input])
		assert.isAbove(me.ground.returned, start)
		assert.isAbove(me.place.y, -me.ground.feel.wade - 0.1)
	})

	it.each([1.2, 18])('rescues a held stick once from a %d m bank and lets the body turn away', height => {
		const game = new Game({
			...createTestLand(),
			floor: (x: number) => (x < 3 ? height : -Infinity),
			water: Function.constant(0)
		})
		game.join(0, Option.some({x: 0, y: height, yaw: 0, z: 0}))
		const input = new ActorInput()
		input.x = 1
		input.lock = -1
		const me = Option.getOrThrow(game.m.fighter(0))
		wait(game, HZ * 2, [input])
		const saved: number = me.ground.returned
		assert.isAbove(saved, 0)
		wait(game, HZ * 8, [input])
		assert.strictEqual(me.ground.returned, saved)
		assert.isBelow(me.place.x, 3)
		input.x = -1
		wait(game, HZ, [input])
		assert.isBelow(me.place.x, 0)
	})

	it('keeps new arrivals apart even before the first step, and separates a shared landing', () => {
		const game = new Game(createTestLand())
		game.join(0)
		game.join(1)
		const a = Option.getOrThrow(game.m.fighter(0))
		const b = Option.getOrThrow(game.m.fighter(1))
		assert.isAtLeast(a.place.distance(b.place), 2)
		assert.isAtMost(a.place.distance(b.place), 3)
		b.place.set(a.place)
		wait(game, HZ)
		assert.isAbove(a.place.distance(b.place), 0.95)
	})

	it('does not carry a standing friend along when another walks through', () => {
		const game = twoFriends()
		const input = new ActorInput()
		input.x = 1
		wait(game, HZ, [input])
		assert.strictEqual(game.v[1]?.x, 1)
		assert.isAbove(Option.getOrThrow(game.m.fighter(0)).place.x, 1)
	})

	it('does not give way off a narrow ledge', () => {
		const game = new Game({
			...createTestLand(),
			floor: (x: number) => (Math.abs(x) < 0.31 ? 1.2 : -Infinity),
			water: Function.constant(0)
		})
		for (const slot of [0, 1]) game.join(slot, Option.some({x: slot * 0.2, y: 1.2, yaw: 0, z: 0}))
		wait(game, HZ)
		for (const slot of [0, 1]) {
			const me = Option.getOrThrow(game.m.fighter(slot))
			assert.isBelow(Math.abs(me.place.x), 0.31)
			assert.isBelow(me.ground.returned, 0)
		}
	})

	it('puts a friend or an enemy back on the last firm deck, even across a checkpoint in midair', () => {
		const land = {
			...createTestLand(),
			floor: (x: number) => (Math.abs(x) < 3 ? 1.2 : -Infinity),
			water: Function.constant(0)
		}
		for (const slot of [0, FRIENDS]) {
			const game = new Game(land)
			game.join(slot, Option.some({x: 1.5, y: 1.2, yaw: 0, z: 0}))
			const body = Option.getOrThrow(game.m.fighter(slot))
			wait(game, 10)
			body.place.x = 4
			wait(game, 6)
			const saved = new Float64Array(game.size)
			game.save(saved)
			const restored = new Game(land)
			assert.isTrue(restored.load(saved))
			for (const world of [game, restored]) {
				const fighter = Option.getOrThrow(world.m.fighter(slot))
				wait(world, HZ - 7)
				assert.closeTo(fighter.place.x, 1.5, 0.01)
				assert.closeTo(fighter.place.y, 1.2, 0.01)
				assert.strictEqual(fighter.alt, 0)
				assert.isAbove(fighter.ground.splash, 0)
			}
		}
	})

	it('reports exact ground elevations, stairs, ledges, drops and solid clearances', () => {
		const land = createTestLand()
		assert.strictEqual(land.floor(0, 0, 0), 0)
		assert.isAbove(land.floor(0, 12, 2), 1)
		assert.isAbove(land.floor(0, 22, 4), land.floor(0, 20, 4))
		assert.strictEqual(land.floor(0, 100, 0), -Infinity)

		const solids = land.near(0, 4, 4)
		assert.isTrue(Array.isReadonlyArrayNonEmpty(solids))
		const post = Array.findFirst(land.near(4.4, 2, 1), solid => solid.radius > 0)
		assert.isTrue(Option.isSome(post))
		Option.map(post, found => {
			const hit = found.gap(4.4 + 0.5, 1, 2, new Way())
			assert.closeTo(hit.d, 0.5 - 0.16, 1e-4)
			assert.closeTo(hit.x, 1, 1e-4)
		})
		assert.strictEqual(BODY_RADIUS, 0.34)
	})
})

describe('a held stick and an upward flick', () => {
	it('keeps walking while the stick is held and stops asking when it goes quiet', () => {
		const game = twoFriends()
		const asked = makeInputs()
		const input = Option.getOrThrow(Array.head(asked))
		input.z = 1
		wait(game, 60, asked)
		const hero = Option.getOrThrow(game.m.fighter(0))
		assert.isAbove(hero.place.z, 0.5)
		input.z = 0
		wait(game, 1, asked)
		assert.strictEqual(hero.want.length(), 0)
	})

	it('runs past the edge of the stick, out of a dash too, until he strikes', () => {
		const game = new Game({
			...createTestLand(),
			floor: Function.constant(0),
			ground: Function.constant(0),
			near: () => []
		})
		game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
		const me = Option.getOrThrow(game.m.fighter(0))
		const input = new ActorInput()
		function goes(stick: number, steps: number) {
			input.z = stick
			input.steer(input.stick)
			wait(game, steps, [input])
			return exactHypot(me.velocity.x, me.velocity.z)
		}
		const full = goes(1, 2 * HZ)
		const run = goes(RUN, HZ)
		assert.isAtLeast(run / full, 1.3)
		assert.isAtMost(run / full, 1.4)
		assert.closeTo(goes(1, HZ), full, 0.1)
		input.word = Word.Dodge
		goes(RUN, 1)
		input.word = Word.None
		assert.isAtLeast(goes(RUN, HZ * 0.6), run - 0.2)
		input.word = Word.Cut
		goes(RUN, 1)
		input.word = Word.None
		assert.isBelow(goes(RUN, HZ * 0.2), full)
	})

	it('jumps out of a run up a stair, at any moment, and comes down running', () => {
		for (const before of Array.range(HZ, HZ + 12)) {
			const game = new Game({...createTestLand(), floor: stair, ground: stair, near: () => []})
			game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
			const me = Option.getOrThrow(game.m.fighter(0))
			const input = new ActorInput()
			input.z = RUN
			wait(game, before, [input])
			const run = exactHypot(me.velocity.x, me.velocity.z)
			input.word = Word.Jump
			wait(game, 1, [input])
			input.word = Word.None
			wait(game, HZ / 6, [input])
			assert.isAbove(me.alt, 0.1)
			wait(game, HZ, [input])
			assert.strictEqual(me.alt, 0)
			assert.isAtLeast(exactHypot(me.velocity.x, me.velocity.z), run - 0.5)
		}
	})

	it('keeps an explicit parry distinct from jumping when nothing threatens', () => {
		for (const word of [Word.Guard, Word.Jump, Word.Parry]) {
			const hero = Option.getOrThrow(twoFriends().m.fighter(0))
			const pilot = new Pilot(hero, () => [])
			pilot.input.ask(gestureOf(word))
			pilot.listen(0)
			pilot.step(0)
			assert.strictEqual(hero.act.name, word === Word.Guard ? 'parry' : 'leap')
		}
	})

	it('remembers a jump even with a still stick, until release, dash or death', () => {
		const hero = Option.getOrThrow(twoFriends().m.fighter(0))
		const pilot = new Pilot(hero, () => [])
		const seed = new Float64Array(64)
		for (const word of [Word.Let, Word.Drop, Word.Dodge]) {
			pilot.input.word = Word.Jump
			pilot.listen(0)
			pilot.step(0)
			pilot.keep(new Tape(seed, {loads: false}))
			const other = new Pilot(hero, () => [])
			other.keep(new Tape(seed, {loads: true}))
			assert.isTrue(hero.holdingJump)
			other.input.word = word
			other.listen(9)
			assert.isFalse(hero.holdingJump)
		}
		hero.dead = true
		pilot.settle(9)
		assert.isFalse(hero.holdingJump)
	})

	it('surveys only real places when preparing bodies and reading their walls back', () => {
		const land = createTestLand()
		const visits = Array.empty<number>()
		const game = new Game({
			...land,
			near: (x, z, r) => {
				visits[visits.length] = x
				return land.near(x, z, r)
			}
		})
		assert.isEmpty(visits)
		game.start(1, 1)
		game.step(makeInputs())
		const seed = new Float64Array(game.size)
		game.save(seed)
		visits.length = 0
		assert.isTrue(game.load(seed))
		assert.isNotEmpty(visits)
		assert.isTrue(Array.every(visits, x => Math.abs(x) < 100))
	})

	it('rejects a checkpoint of the same size under different combat rules', () => {
		const game = twoFriends()
		const seed = new Float64Array(game.size)
		game.save(seed)
		seed[Number.decrement(seed.length)] = 0
		assert.isFalse(game.load(seed))
	})
})

describe('how a body feels in the hand', () => {
	it('counts from the next step on, for its own kind alone', () => {
		const game = new Game(createTestLand())
		game.start(1, 1)
		const hero = Option.getOrThrow(game.m.fighter(0))
		const foe = Option.getOrThrow(game.m.fighter(FRIENDS))
		const fall: Handling['fall'] = HERO_KIND.handling.fall
		const usual: number = fall.gravity
		hero.alt = 3
		foe.alt = 3
		fall.gravity = usual / 2
		game.step(makeInputs())
		fall.gravity = usual
		assert.closeTo(hero.vy, -usual / 2 / HZ, 1e-9)
		assert.closeTo(foe.vy, -usual / HZ, 1e-9)
	})
})

describe('four enemies of any mix', () => {
	it('keys a voice by the same moving body, independently of another world in the same slot', () => {
		const game = twoFriends()
		const body = Option.getOrThrow(game.m.fighter(1))
		const other = Option.getOrThrow(twoFriends().m.fighter(1))
		const voices = MutableHashMap.make([body, 1], [other, 2])
		wait(game, 12)
		MutableHashMap.remove(voices, body)
		assert.strictEqual(MutableHashMap.size(voices), 1)
		assert.isFalse(MutableHashMap.has(voices, body))
		assert.deepStrictEqual(MutableHashMap.get(voices, other), Option.some(2))
	})

	it.each(Array.range(0, 5))('fight on the same from a checkpoint taken at %d seconds', seconds => {
		const [game, copy] = [new Game(createTestLand()), new Game(createTestLand())]
		forRange(0, 3, slot => {
			game.join(slot, Option.some({x: slot * 1.5, y: 0, yaw: 0, z: 0}))
		})
		forRange(0, ENEMIES, nth => {
			const at = Option.some({x: nth * 1.5 - 1.2, y: 0, yaw: Math.PI, z: 6})
			game.join(FRIENDS + nth, at, {ground: 0, kind: (nth + seconds) % ENEMY_KINDS.length, nth: 0})
		})
		const asked = makeInputs()
		function strike(tick: number) {
			forRange(0, 3, slot => {
				const input = asked[slot] ?? new ActorInput()
				input.lock = FRIENDS + slot
				input.word = tick % (40 + slot) === 0 ? Word.Cut : Word.None
			})
		}
		forRange(0, 60 + seconds * HZ, tick => {
			strike(tick)
			game.step(asked)
		})
		const [page, other] = [new Float64Array(game.size), new Float64Array(game.size)]
		game.save(page)
		copy.load(page)
		forRange(0, 3 * HZ, tick => {
			strike(tick)
			game.step(asked)
			strike(tick)
			copy.step(asked)
		})
		game.save(page)
		copy.save(other)
		assert.deepStrictEqual(page, other)
	})
})

describe('a dash', () => {
	it.each([
		['on the ground', Word.None, 1],
		['in the air', Word.Jump, HZ / 5],
		['after a cut', Word.Cut, HZ / 4]
	])('comes again after the same wait %s, however often it is asked for', (_where, first, steps) => {
		const hero = new Dasher()
		hero.ask(first)
		hero.ask(Word.None, steps)
		hero.ask(Word.Dodge, 3 * PAUSE)
		const [one = 0] = hero.begun
		assert.isBelow(one, steps + HZ / 4)
		assert.deepStrictEqual(
			Array.take(hero.begun, 3),
			Array.map([0, 1, 2], nth => one + nth * PAUSE)
		)
	})

	it.each([
		{again: [1, 1 + PAUSE], early: 0.15},
		{again: [1], early: 0.16}
	])('is kept when it is asked for $early s too early: starts at $again', row => {
		const hero = new Dasher()
		hero.ask(Word.Dodge)
		hero.ask(Word.None, Number.decrement(Number.round(PAUSE - row.early * HZ, 0)))
		hero.ask(Word.Dodge)
		hero.ask(Word.None, HZ)
		assert.deepStrictEqual(hero.begun, row.again)
	})

	it('leaves a run and a loading blow alone when it is refused', () => {
		const hero = new Dasher()
		hero.input.z = RUN
		hero.ask(Word.Dodge)
		hero.ask(Word.None, HZ / 2)
		const run = exactHypot(hero.me.velocity.x, hero.me.velocity.z)
		hero.ask(Word.Dodge)
		assert.closeTo(exactHypot(hero.me.velocity.x, hero.me.velocity.z), run, 0.1)
		assert.strictEqual(hero.me.denied, hero.me.time - 1 / HZ)
		hero.input.z = 0
		hero.ask(Word.Charge)
		hero.ask(Word.Dodge)
		assert.strictEqual(hero.me.act.name, 'heavy')
	})

	it('waited for, ends a loading blow only when it comes', () => {
		const hero = new Dasher()
		hero.ask(Word.Dodge)
		hero.ask(Word.None, HZ / 2)
		hero.ask(Word.Charge)
		hero.ask(Word.None, PAUSE - HZ / 2 - 12)
		hero.ask(Word.Dodge)
		hero.ask(Word.None, 5)
		assert.strictEqual(hero.me.act.name, 'heavy')
		hero.ask(Word.None, 10)
		assert.strictEqual(hero.me.act.name, 'dodge')
		hero.ask(Word.None, HZ)
		assert.notStrictEqual(hero.me.act.name, 'heavy')
	})

	it('is given back once by one blow, not again by its end', () => {
		const hero = new Dasher()
		hero.meets({again: true, before: 0.1, into: false, move: 'slam'})
		assert.strictEqual(hero.begun.length, 2)
		assert.isAbove(hero.me.pause, 0)
	})

	it.each([
		{back: false, before: 0.5, hit: true},
		{back: true, before: 0.25, hit: false},
		{back: true, before: 0.1, hit: false}
	])('$before s before a sheet drops on him, away from under it, gives the next one back: $back', row => {
		const hero = new Dasher()
		hero.meets({before: row.before, into: false, kind: 3, move: 'sheet'})
		assert.deepStrictEqual({back: hero.me.pause === 0, hit: hero.me.hp < hero.me.full}, {back: row.back, hit: row.hit})
	})

	it.each([
		{back: true, before: 0.15, hit: false, into: false},
		{back: true, before: 0.15, hit: false, into: true}
	])('$before s before the Doorman throws his door down, past him $into, gives the next one back: $back', row => {
		const hero = new Dasher()
		hero.meets({before: row.before, into: row.into, kind: 4, move: 'slam'})
		assert.deepStrictEqual({back: hero.me.pause === 0, hit: hero.me.hp < hero.me.full}, {back: row.back, hit: row.hit})
	})

	it.each([
		{back: true, before: 0.25, into: false},
		{back: true, before: 0.1, into: false},
		{back: true, before: 0.05, into: true},
		{back: false, before: 0.25, into: true},
		{back: false, before: 0.6, into: false}
	])('$before s before the edge, into it $into, gives the next one back: $back', row => {
		const hero = new Dasher()
		hero.meets(row)
		assert.strictEqual(hero.me.pause === 0, row.back)
		if (row.back) assert.strictEqual(hero.me.hp, hero.me.full)
	})
})

describe('meeting in the square', () => {
	it('a returning friend does not aim at a new enemy in the same place', () => {
		const land = createTestLand()
		const game = new Game(land)
		game.start(1, 1)
		const input = new ActorInput()
		input.lock = FRIENDS
		game.m.hear(0, input)
		const friend = Option.getOrThrow(game.m.fighter(0))
		wait(game, 1)
		assert.strictEqual(friend.foe.slot, FRIENDS)
		game.m.leave(0)
		game.m.raise(FRIENDS, 100, Option.some(land.start.foe), 0)
		game.m.resume(0)
		game.m.heard(0, input)
		assert.strictEqual(input.lock, -1)
		assert.strictEqual(friend.foe.slot, -1)
	})

	it.each([
		{ask: Word.Charge, does: 'lets go of a blow he loads', left: ''},
		{ask: Word.Cut, does: 'goes on with a cut', left: 'cut1'}
	])('a friend who leaves $does', row => {
		const game = twoFriends()
		const asked = makeInputs()
		Option.getOrThrow(Array.get(asked, 0)).word = row.ask
		wait(game, 12, asked)
		assert.isAbove(game.v[0]?.move ?? 0, 0)
		game.leave(0)
		game.resume(0, {arrives: false})
		wait(game, 1)
		assert.strictEqual(game.v[0]?.move, moveOf(row.left))
		wait(game, 2 * HZ)
		assert.strictEqual(game.v[0]?.move, 0)
	})

	it('leaves room for friends', () => {
		const game = new Game(createTestLand())
		game.start(2, 0)
		const first = Option.getOrThrow(Array.get(game.v, 0))
		const next = Option.getOrThrow(Array.get(game.v, 1))
		assert.isTrue(Number.between(Math.hypot(first.x - next.x, first.z - next.z), {maximum: 3, minimum: 2}))
	})

	it('gives more grounds than places their guards, taking them from where nobody is', () => {
		const land = createTestLand()
		const encounters = Array.makeBy(Number.increment(ENEMIES), key =>
			testEncounter({x: 0, y: 0, yaw: Math.PI, z: key * 200}, {key, population: ['doorman']})
		)
		const game = new Game({...land, encounters, floor: Function.constant(0)})
		game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
		const hero = Option.getOrThrow(game.m.fighter(0))
		for (const fight of encounters) {
			hero.place.z = fight.at.z
			game.step(makeInputs())
			game.encounter()
		}
		const kept = pipe(game.m.grounds, Array.fromIterable, Array.drop(FRIENDS), Array.sort(Number.Order))
		assert.deepStrictEqual(kept, Array.range(1, ENEMIES))
	})
})

describe('the colour of a cloak', () => {
	it('is another one for each of eight, and stays while a place is kept', () => {
		const game = new Game(createTestLand())
		forRange(0, 8, slot => {
			game.join(slot)
		})
		assert.deepStrictEqual(Array.take(colours(game), 9), [0, 1, 2, 3, 4, 5, 6, 7, -1])
		game.leave(3)
		game.join(8)
		assert.notStrictEqual(colours(game)[8], 3)
		game.resume(3, {arrives: false})
		assert.strictEqual(colours(game)[3], 3)
	})

	it('goes to the next arrival once its place is free', () => {
		const game = new Game(createTestLand())
		forRange(0, 3, slot => {
			game.join(slot)
		})
		game.free(1)
		game.join(5)
		assert.strictEqual(colours(game)[5], 1)
	})
})

describe('friends help each other up', () => {
	it('never waits more than five seconds, even if the last friend falls just before the deadline', () => {
		const game = new Game(createTestLand())
		game.start(2, 0)
		fell(game, 0)
		wait(game, Number.decrement(5 * HZ))
		assert.isTrue(game.v[0]?.dead)
		fell(game, 1)
		wait(game, 1)
		assert.isFalse(game.v[0].dead)
	})

	it('lifts after a second and a half beside him, and starts over when he who lifts strikes', () => {
		const game = twoFriends()
		fell(game, 0)
		wait(game, AID.hold - 5)
		function held() {
			return game.friends[0]?.held ?? 0
		}
		assert.strictEqual(held(), AID.hold - 5)

		const asked = makeInputs()
		asked[1]?.ask(gestureOf(Word.Cut))
		wait(game, 1, asked)
		assert.strictEqual(held(), 0)
		// Until his cut is over he does not help.
		while (held() === 0) wait(game, 1)
		wait(game, AID.hold - 2)
		assert.isTrue(game.v[0]?.dead)

		const page = new Float64Array(game.size)
		game.save(page)
		const copy = new Game(createTestLand())
		assert.isTrue(copy.load(page))
		for (const one of [game, copy]) {
			wait(one, 1)
			assert.strictEqual(one.v[0]?.hp, 100)
			assert.strictEqual(one.v[0]?.immune, AID.immune)
		}
	})

	it.each([0, 1])('starts over when either of the two leaves just before the end: %d', leaver => {
		const game = twoFriends()
		fell(game, 0)
		wait(game, Number.decrement(AID.hold))
		assert.strictEqual(game.friends[0]?.held, Number.decrement(AID.hold))
		game.leave(leaver)
		game.resume(leaver, {arrives: false})
		wait(game, Number.decrement(AID.hold))
		assert.isTrue(game.v[0]?.dead)
		wait(game, 1)
		assert.isFalse(game.v[0].dead)
	})

	it('gets up some way off when nobody comes', () => {
		const game = new Game(createTestLand())
		game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
		game.join(1, Option.some({x: 0, y: 0, yaw: 0, z: 9}))
		fell(game, 0)
		wait(game, Number.decrement(AID.wait))
		assert.strictEqual(game.untilRise(0), 1 / HZ)
		const view = Option.getOrThrow(Array.get(game.v, 0))
		assert.isTrue(view.dead)
		const before = Struct.pick(view, ['x', 'z'])
		wait(game, 1)
		assert.isFalse(view.dead)
		const far = Math.hypot(before.x - view.x, before.z - view.z)
		assert.isTrue(Number.between(far, {maximum: AID.max + 0.01, minimum: AID.min - 0.01}))
	})

	it('gets up away from every enemy, and none of them follows him out of its ground', () => {
		const land = createTestLand()
		const at = {x: 0, y: land.floor(0, 50, 99), yaw: 0, z: 50}
		const game = new Game({...land, encounters: [testEncounter(at)]})
		game.join(0, Option.some({...at, z: 46}))
		game.encounter()
		wait(game, 1)
		assert.isTrue(game.m.hunting(FRIENDS, 0))
		fell(game, 0)
		wait(game, AID.wait)
		const view = Option.getOrThrow(Array.get(game.v, 0))
		assert.isFalse(view.dead)
		assert.isAbove(Math.hypot(view.x, view.z - at.z), 19)
		assert.isFalse(game.m.hunting(FRIENDS, 0))
	})

	it('starts over when all lie there, with the enemy whole again', () => {
		const game = twoFriends()
		game.join(FRIENDS, Option.some({x: 5, y: 0, yaw: 0, z: 0}))
		const foe = Option.getOrThrow(game.m.fighter(FRIENDS))
		foe.hp = 11
		fell(game, 0)
		fell(game, 1)
		wait(game, Number.decrement(AID.wipe))
		assert.strictEqual(game.untilRise(0), 1 / HZ)
		assert.isTrue(game.v[0]?.dead)
		wait(game, 1)
		assert.strictEqual(game.v[0].hp, 100)
		assert.strictEqual(game.untilRise(0), Infinity)
		assert.strictEqual(game.v[1]?.hp, 100)
		assert.strictEqual(Option.getOrThrow(Array.get(game.v, FRIENDS)).hp, foe.full)
	})

	it('raises an enemy where he belongs, whichever place he took', () => {
		const encounters = Array.map([400, 0], (x, key) => testEncounter({x, y: 0, yaw: 0, z: 0}, {key}))
		const game = new Game({...createTestLand(), encounters, floor: Function.constant(0)})
		game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
		game.encounter()
		assert.isTrue(game.v[FRIENDS]?.on)
		fell(game, 0)
		wait(game, AID.wipe)
		assert.isBelow(game.v[FRIENDS].x, 20)
	})

	it('keeps each boss away on his own time', () => {
		const encounters = Array.map([0, 100], (x, key) =>
			testEncounter({x, y: 0, yaw: 0, z: 0}, {key, population: ['doorman']})
		)
		const game = new Game({...createTestLand(), encounters, floor: Function.constant(0)})
		game.join(0, Option.some({x: 5, y: 0, yaw: 0, z: 0}))
		game.encounter()
		fell(game, FRIENDS)
		wait(game, 1)
		game.encounter()
		game.leave(FRIENDS)
		game.encounter()
		assert.isFalse(game.v[FRIENDS]?.on)
		Option.getOrThrow(game.m.fighter(0)).place.x = 95
		wait(game, 1)
		game.encounter()
		assert.isTrue(game.v[FRIENDS].on)
		assert.strictEqual(game.m.grounds[FRIENDS], 1)
		const page = new Float64Array(game.size)
		game.save(page)
		const copy = new Game(game.land)
		assert.isTrue(copy.load(page))
		copy.leave(FRIENDS)
		Option.getOrThrow(copy.m.fighter(0)).place.x = 5
		wait(copy, 1)
		copy.encounter()
		assert.isFalse(copy.v[FRIENDS]?.on)
	})

	it('leaves the ground of a defeated boss empty for three minutes, even after a wipe', () => {
		const at = {x: 0, y: 0, yaw: 0, z: 0}
		const game = new Game({
			...createTestLand(),
			encounters: [testEncounter(at, {population: ['doorman'], radius: 13, wakes: 15})],
			floor: Function.constant(0)
		})
		game.join(0, Option.some({...at, x: 9}))
		game.encounter()
		fell(game, FRIENDS)
		wait(game, 1)
		fell(game, 0)
		wait(game, AID.wipe)
		game.encounter()
		assert.isTrue(game.v[FRIENDS]?.dead)
		game.leave(FRIENDS)
		wait(game, 170 * HZ)
		game.join(1, Option.some({...at, x: -9}))
		game.encounter()
		assert.isFalse(game.v[FRIENDS].on)
		wait(game, 11 * HZ)
		game.encounter()
		assert.isTrue(game.v[FRIENDS].on)
	})
})

describe('what a friend asks', () => {
	it('counts a step once and refuses a defence that comes after its step', () => {
		const sender = new Commands()
		const receiver = new Commands()
		forRange(1, 13, tick => {
			sender.put(tick, {gesture: tick === 4 ? gestureOf(Word.Parry) : 0, stick: 0})
		})
		assert.deepStrictEqual(receiver.hear(sender.packet(6), 6, 5), Option.some(true))
		assert.strictEqual(receiver.refused, 1)
		assert.deepStrictEqual(receiver.hear(sender.packet(6), 6, 5), Option.some(false))
		assert.strictEqual(receiver.refused, 1)
		assert.deepStrictEqual(receiver.hear(sender.packet(12), 12, 5), Option.some(true))
		assert.deepStrictEqual(receiver.hear(sender.packet(9), 12, 5), Option.some(false))
	})

	it('carries a late stick for at most its unplayed duration without replaying the parry', () => {
		const sender = new Commands()
		const receiver = new Commands()
		sender.put(6, {gesture: gestureOf(Word.Parry), stick: 83})
		receiver.hear(sender.packet(6), 30, 30)
		forRange(31, 38, tick => {
			receiver.carry(tick)
		})
		assert.strictEqual(receiver.asked(31).stick, 83)
		assert.strictEqual(receiver.asked(31).gesture, 0)
		assert.strictEqual(receiver.asked(36).stick, 83)
		assert.isFalse(receiver.has(37))
	})

	it('does not resume an older stick after a late release', () => {
		const sender = new Commands()
		const receiver = new Commands()
		sender.put(10, {gesture: 0, stick: 83})
		receiver.hear(sender.packet(10), 10, 0)
		sender.put(13, {gesture: 0, stick: 0})
		receiver.hear(sender.packet(13), 16, 16)
		forRange(17, 30, tick => {
			receiver.carry(tick)
		})
		assert.strictEqual(receiver.asked(25).stick, 0)
	})

	it('rescues a slightly late cut or dodge onto the next open step without replaying old parries', () => {
		const sender = new Commands()
		const receiver = new Commands()
		sender.put(10, {gesture: gestureOf(Word.Cut), stick: 100})
		sender.put(11, {gesture: 0, stick: 100})
		receiver.hear(sender.packet(11), 13, 12)
		assert.strictEqual(receiver.asked(13).gesture, gestureOf(Word.Cut))
		assert.strictEqual(receiver.asked(13).stick, 100)
	})

	it('rescues a late dodge of somebody who walks, whose stick was carried on meanwhile, once', () => {
		const sender = new Commands()
		const receiver = new Commands()
		sender.put(9, {gesture: 0, stick: 100})
		receiver.hear(sender.packet(9), 9, 8)
		for (const tick of [10, 11, 12]) receiver.carry(tick)
		sender.put(10, {gesture: gestureOf(Word.Dodge), stick: 100})
		sender.put(11, {gesture: 0, stick: 100})
		receiver.hear(sender.packet(11), 13, 12)
		assert.strictEqual(receiver.asked(13).gesture, gestureOf(Word.Dodge))
		sender.put(14, {gesture: 0, stick: 100})
		receiver.hear(sender.packet(14), 14, 13)
		assert.strictEqual(receiver.asked(14).gesture, 0)
	})

	it('refuses what nobody could have sent', () => {
		const sender = new Commands()
		sender.put(3, {gesture: gestureOf(Word.Cut), stick: 700})
		const good = sender.packet(3)
		const none = Option.none<boolean>()
		assert.deepStrictEqual(new Commands().hear(good.subarray(0, -1), 3, 0), none)
		assert.deepStrictEqual(new Commands().hear(new Uint8Array([...good, 0]), 3, 0), none)
		assert.deepStrictEqual(new Commands().hear(new Uint8Array(600), 3, 0), none)
		assert.deepStrictEqual(new Commands().hear(good, 3, 0), Option.some(true))
	})

	it('brings a hook to whom or what it was thrown at, and refuses one that nobody could have thrown', () => {
		const sent = new ActorInput()
		sent.word = Word.Hook
		const got = new ActorInput()
		for (const who of [0, FRIENDS + 2, Number.decrement(ACTORS)]) {
			sent.who = who
			got.ask(sent.gesture)
			assert.deepStrictEqual(Struct.pick(got, ['who', 'word']), {who, word: Word.Hook})
		}
		sent.who = ACTORS
		const sender = new Commands()
		sender.put(3, {gesture: sent.gesture, stick: 0})
		assert.deepStrictEqual(new Commands().hear(sender.packet(3), 3, 0), Option.none<boolean>())
	})

	it('comes back as it was sent', () => {
		const input = new ActorInput()
		input.steer(200 * 256 + 90)
		input.lock = FRIENDS + 2
		input.word = Word.Let
		input.way = -1.25
		input.held = 400
		const back = new ActorInput()
		back.steer(input.stick)
		back.ask(input.gesture)
		assert.closeTo(back.x, input.x, 0.01)
		assert.closeTo(back.z, input.z, 0.01)
		assert.closeTo(back.way, input.way, 1e-4)
		assert.strictEqual(back.lock, input.lock)
		assert.strictEqual(back.word, input.word)
		assert.strictEqual(back.held, input.held)
	})
})

// One friend, and somebody else before him.
class Throw {
	readonly asked = makeInputs()
	readonly game = new Game(createTestLand())
	readonly me: Fighter
	readonly other: Fighter

	constructor(slot: number, z: number) {
		this.game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
		this.game.join(slot, Option.some({x: 0, y: this.game.land.floor(0, z, 9), yaw: Math.PI, z}))
		this.me = Option.getOrThrow(this.game.m.fighter(0))
		this.other = Option.getOrThrow(this.game.m.fighter(slot))
	}

	// The rope takes an enemy only from who is locked on him.
	locks() {
		Option.getOrThrow(Array.get(this.asked, 0)).lock = FRIENDS
	}

	// What one of them asks in the next step, and nothing after it.
	ask(slot: number, word: number, who = -1) {
		const input = Option.getOrThrow(Array.get(this.asked, slot))
		input.word = word
		input.who = who
		input.way = Math.PI / 2
		wait(this.game, 1, this.asked)
		input.done()
	}
}

describe('the hook', () => {
	it.each([false, true])('brings a friend to his side and leaves him as he was, fallen: %s', isFallen => {
		const two = new Throw(1, 9)
		if (isFallen) fell(two.game, 1)
		two.ask(0, Word.Hook, 1)
		wait(two.game, 30)
		assert.isTrue(two.other.away)
		wait(two.game, 200)
		assert.isBelow(two.me.place.distance(two.other.place), 1.6)
		assert.closeTo(two.me.place.z, 0, 0.3)
		assert.closeTo(two.other.place.y, 0, 0.05)
		assert.strictEqual(two.other.dead, isFallen)
	})

	it('lets a friend finish his blow, and dash out of it at any moment', () => {
		const two = new Throw(1, 9)
		two.ask(1, Word.Cut)
		two.ask(0, Word.Hook, 1)
		wait(two.game, 12)
		assert.strictEqual(two.other.act.name, 'cut1')
		wait(two.game, 60)
		assert.strictEqual(two.other.act.name, 'tow')
		two.ask(1, Word.Dodge)
		assert.strictEqual(two.other.act.name, 'dodge')
		wait(two.game, 120)
		assert.isAbove(two.other.place.z, 2)
	})

	it('swings him round an enemy that is no lighter than he is, and moves nobody else', () => {
		const two = new Throw(FRIENDS, 11)
		two.locks()
		two.ask(0, Word.Hook, FRIENDS)
		wait(two.game, 30)
		assert.strictEqual(two.me.act.name, 'swing')
		wait(two.game, 60)
		assert.isAbove(two.me.place.z, 5)
		assert.isFalse(two.other.hook.towed)
	})

	it.each([0, 9])('brings a light enemy to him, open for a blow, unless it is hardened: %d s', steel => {
		const two = new Throw(FRIENDS, 11)
		two.other.weight = 40
		two.other.steel = steel
		two.locks()
		two.ask(0, Word.Hook, FRIENDS)
		const names = Array.makeBy(150, () => {
			wait(two.game, 1)
			return two.other.act.name
		})
		assert.strictEqual(Array.contains(names, 'broken'), steel === 0)
		assert.isBelow(two.me.place.z, 1)
	})
})

describe('whom a phone has', () => {
	it('takes in the whole fight within the 130 m sight horizon, and nobody beyond it', () => {
		const game = new Game(createTestLand())
		const row = [0, 128, 133, 138, 170] as const
		Array.forEach(row, (z, slot) => {
			game.join(slot, Option.some({x: 0, y: 0, yaw: 0, z}))
		})
		const sight = new Sight()
		assert.isTrue(sight.look(game, 0))
		sight.take()
		const seen = Array.map(row, (_z, slot) => sight.sees(slot))
		assert.deepStrictEqual(seen, [true, true, true, true, false])
		assert.isFalse(sight.look(game, 0))
		game.leave(3)
		assert.isTrue(sight.look(game, 0))
	})

	it('keeps a boss alive within the 120 m draw horizon even past 40 m from his ground', () => {
		const land = createTestLand()
		const fight = testEncounter({x: 0, y: 0, yaw: Math.PI, z: 0}, {population: ['doorman']})
		const game = new Game({...land, encounters: [fight], floor: Function.constant(0)})
		game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
		game.encounter()
		const foe = Option.getOrThrow(game.m.fighter(FRIENDS))
		const hero = Option.getOrThrow(game.m.fighter(0))
		foe.place.z = 20
		hero.place.z = 110
		game.read()
		game.encounter()
		assert.strictEqual(game.v[FRIENDS]?.on, true)
		hero.place.z = 160
		game.read()
		game.encounter()
		assert.strictEqual(game.v[FRIENDS]?.on, false)
	})
})

describe('portable maths', () => {
	it('matches host transcendentals within ulp bounds with portable deterministic exact math', () => {
		for (const x of [-5.2, -1.23456, -0.3, 0, 0.3, 1.23456, 5.2, 100.5]) {
			assert.closeTo(exactSin(x), Math.sin(x), 1e-12)
			assert.closeTo(exactCos(x), Math.cos(x), 1e-12)
			assert.closeTo(exactTan(x), Math.tan(x), 1e-11)
			assert.closeTo(exactExp(x * 0.1), Math.exp(x * 0.1), 1e-12)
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

describe('a journal without changes', () => {
	it('does not turn a fallen head after the last lock', () => {
		const game = twoFriends()
		game.join(FRIENDS, Option.some({x: 0, y: 0, yaw: 3, z: 6}))
		const asked = makeInputs()
		Option.getOrThrow(Array.head(asked)).lock = FRIENDS
		wait(game, 2, asked)
		const hero = Option.getOrThrow(game.m.fighter(0))
		assert.isTrue(hero.sees)
		fell(game, 0)
		wait(game, 2, asked)
		assert.isFalse(hero.sees)
	})

	it('finds no fault with the same fight far out, where a mark is told in coarse steps', () => {
		const game = new Game(createTestLand())
		game.join(0, Option.some({x: 524_288.03, y: 0, yaw: 0, z: 0}))
		const page = new Float64Array(game.size)
		game.save(page)
		const phone = new Phone(() => new Game(createTestLand()), 0, page)
		const sight = new Sight()
		sight.look(game, 0)
		sight.take()
		phone.receive(writeFrame(game, [], Option.some(sight)))
		assert.strictEqual(phone.faults, 0)
	})

	it('interpolates the slope under each pose but never crosses a respawn', () => {
		const game = twoFriends()
		const page = new Float64Array(game.size)
		game.save(page)
		const phone = new Phone(() => new Game(createTestLand()), 0, page)
		for (const actor of Array.take(phone.shown, 2)) {
			const x = actor.path.read(100).x
			const y = actor.path.at.y
			actor.x = Number.increment(x)
			actor.y = y + 0.165
			actor.ride = -0.125
			actor.path.record(2, actor)
			const half = actor.path.read(100 + 3000 / HZ)
			assert.strictEqual(half.x, x + 0.5)
			assert.closeTo(half.y, y + 0.02, 1e-8)
			actor.x = x + 25
			actor.returned = 4
			actor.path.record(4, actor)
			assert.strictEqual(actor.path.read(130).x, actor.x)
		}
	})

	it('carries a held stick and lock into both copies when a friend joins', () => {
		const game = twoFriends()
		game.join(FRIENDS, Option.some({x: 0, y: 0, yaw: 3, z: 6}))
		const asked = makeInputs()
		const input = Option.getOrThrow(Array.head(asked))
		input.x = 0.43
		input.z = 0.9
		input.lock = FRIENDS
		wait(game, 9, asked)
		const page = new Float64Array(game.size)
		game.save(page)
		const phone = new Phone(() => new Game(createTestLand()), 1, page)
		const journal = new Journal()
		journal.begin(10)
		wait(game, 3, asked)
		phone.receive(journal.packet(12, new Sight(), 9))
		forRange(10, 13, tick => phone.advance(tick, new ActorInput()))
		game.save(page)
		const copy = new Float64Array(game.size)
		for (const other of [phone.closed, phone.live]) {
			other.save(copy)
			assert.deepStrictEqual(copy, page)
		}
	})

	it('copies blade speed, move mark, dash direction and one-shot mantle gust to a remote puppet without dropping in midair', () => {
		const game = twoFriends()
		const page = new Float64Array(game.size)
		game.save(page)
		const phone = new Phone(() => new Game(createTestLand()), 0, page)
		const remote = Option.getOrThrow(phone.closed.m.fighter(1))
		const asked = makeInputs()
		const second = Option.getOrThrow(Array.get(asked, 1))
		second.word = Word.Cut
		phone.closed.step(asked)
		remote.gust = 0.8
		remote.fast = 0.9
		remote.begun = 3
		remote.alt = 0.7
		remote.vy = 2.5
		remote.act.dir = 1.5
		phone.closed.read()
		const puppet = Option.getOrThrow(phone.puppet(1))
		const view = Option.getOrThrow(Array.get(phone.closed.v, 1))
		const mark = new Mark()
		puppet.record(2, remote, lifeOf(mark, view))
		puppet.sample(2, 1 / 60)
		assert.closeTo(puppet.body.fast, 0.9, 1e-4)
		assert.strictEqual(puppet.body.begun, 3)
		assert.strictEqual(puppet.body.mark, Number.increment(3 * 64))
		assert.closeTo(puppet.body.act.dir, 1.5, 1e-4)
		assert.closeTo(puppet.body.gust, 0.8, 1e-4)
		puppet.body.gust = 0
		puppet.record(4, remote, lifeOf(mark, view))
		puppet.sample(4, 1 / 60)
		assert.strictEqual(puppet.body.gust, 0)
		// Dry coast while airborne must not snap alt to 0.
		const altBefore: number = puppet.body.alt
		puppet.sample(6, 1 / 60)
		assert.isAbove(puppet.body.alt, altBefore - 0.1)
	})

	it('takes a jumping friend along a wall without news, never through it, off the floor or on for long', () => {
		const game = twoFriends()
		const remote = Option.getOrThrow(game.m.fighter(1))
		const puppet = new Puppet(1, game.land)
		// The wall of the training lane is at x = 6.
		remote.place.put(5.6, 0, 0)
		remote.velocity.put(6, 0, 4)
		remote.alt = 0.6
		remote.vy = 3
		puppet.record(0, remote, {down: false, immune: 0, life: 1})
		puppet.sample(0, 1 / 60)
		forRange(1, 120, frame => {
			const before: number = puppet.at.z
			puppet.sample(frame * 2, 1 / 60)
			assert.isAbove(puppet.at.z, before)
			assert.isAtMost(puppet.at.x, 6 - BODY_RADIUS)
			assert.closeTo(puppet.at.y, puppet.body.alt, 1e-6)
			assert.closeTo(puppet.body.rig.ground, 0, 1e-6)
		})
		// A fifth of a second's way.
		assert.closeTo(puppet.at.z, 0.8, 0.05)
	})

	it('takes a friend without news through a narrow door, and never through a thin wall in one long picture', () => {
		const game = twoFriends()
		const remote = Option.getOrThrow(game.m.fighter(1))
		function shownAfter(near: readonly Solid[]) {
			const puppet = new Puppet(1, {...game.land, floor: Function.constant(0), near: Function.constant(near)})
			remote.place.put(-0.7, 0, 0)
			remote.velocity.put(21, 0, 0)
			puppet.record(0, remote, {down: false, immune: 0, life: 1})
			puppet.sample(0, 0.1)
			forRange(1, 10, frame => {
				puppet.sample(frame * 12, 0.1)
			})
			return puppet.at.x
		}
		const open = shownAfter([])
		const posts = Array.map([-1, 1], side => makeBox({hx: 0.15, hz: 1, x: 0, y0: 0, y1: 3, z: side * 1.37}))
		assert.isAbove(open, 2)
		assert.closeTo(shownAfter(posts), open, 1e-6)
		assert.isAtMost(shownAfter([makeBox({hx: 0.02, hz: 4, x: 0, y0: 0, y1: 3, z: 0})]), -BODY_RADIUS)
	})

	it('shows confirmed health when a stationary friend runs dry and catches up', () => {
		const game = twoFriends()
		const page = new Float64Array(game.size)
		game.save(page)
		const phone = new Phone(() => new Game(createTestLand()), 0, page)
		const puppet = Option.getOrThrow(phone.puppet(1))
		const remote = Option.getOrThrow(phone.closed.m.fighter(1))
		const view = Option.getOrThrow(Array.get(phone.closed.v, 1))
		const mark = new Mark()
		remote.hp = 73
		phone.closed.read()
		puppet.record(2, remote, lifeOf(mark, view))
		puppet.sample(HZ, 0.25)
		assert.strictEqual(puppet.body.hp, 73)
		remote.hp = 100
		phone.closed.read()
		puppet.record(HZ + 4, remote, lifeOf(mark, view))
		puppet.sample(HZ + 2, 1 / 60)
		assert.strictEqual(puppet.body.hp, 100)
		assert.strictEqual(puppet.life, 1)
	})

	it('resets remote puppet playback and lateness baselines on realign after time away', () => {
		const game = twoFriends()
		const page = new Float64Array(game.size)
		game.save(page)
		const phone = new Phone(() => new Game(createTestLand()), 0, page)
		phone.newsArrived(1000)
		phone.present(1000)
		// Advance world 10 seconds while away, then realign.
		const asked = makeInputs()
		Option.getOrThrow(Array.get(asked, 1)).z = 1
		wait(game, 10 * HZ, asked)
		game.save(page)
		phone.realign(page)
		phone.newsArrived(11_000)
		phone.present(11_000)
		const metrics = phone.metrics({ends: true})
		assert.isBelow(metrics.delay, 100)
		assert.strictEqual(metrics.jitter, 0)
		const puppet = Option.getOrThrow(phone.puppet(1))
		assert.closeTo(puppet.at.z, Option.getOrThrow(Array.get(game.v, 1)).z, 0.25)
	})

	it('plays on at once in a world that came back older, without what was asked in the one before', () => {
		const game = twoFriends()
		const page = new Float64Array(game.size)
		game.save(page)
		const phone = new Phone(() => new Game(createTestLand()), 0, page)
		wait(game, 480)
		const later = new Float64Array(game.size)
		game.save(later)
		phone.realign(later)
		const input = new ActorInput()
		const spoken = Array.empty<number>()
		function speak(tick: number) {
			spoken[spoken.length] = tick
		}
		phone.play({clock: 480, estimate: 492, heard: 480, woke: false}, Function.constant(input), speak)
		assert.isAbove(phone.now, 480)
		spoken.length = 0
		Option.getOrThrow(game.m.fighter(0)).hp = 25
		game.read()
		const sight = new Sight()
		sight.look(game, 0)
		sight.take()
		phone.receive(writeFrame(game, [], Option.some(sight)))
		phone.play({clock: 483, estimate: 495, heard: 480, woke: false}, Function.constant(input), speak)
		spoken.length = 0
		assert.closeTo(Option.getOrThrow(Array.head(phone.shown)).life, 0.25, 0.01)

		phone.realign(page)
		assert.strictEqual(Option.getOrThrow(Array.head(phone.shown)).life, 1)
		assert.strictEqual(phone.now, 0)
		assert.isFalse(phone.mine.has(481))
		input.z = 1
		for (const clock of [0, 30, 60]) {
			phone.play({clock, estimate: clock + 12, heard: clock, woke: false}, Function.constant(input), speak)
			phone.closed.save(later)
		}
		assert.deepStrictEqual(Array.take(spoken, 4), [3, 6, 9, 12])
		assert.isAbove(Option.getOrThrow(phone.live.m.fighter(0)).place.z, 0.05)
	})

	it('spreads replay catch-up across pictures without starving 20 fps, lagging above 120 Hz, or stalling follow()', () => {
		const game = twoFriends()
		const page = new Float64Array(game.size)
		game.save(page)
		const input = new ActorInput()
		const read = Function.constant(input)
		// 1) 60/30/24/20 fps: spreads catch-up across frames and finishes correcting live even at 20 fps.
		for (const ticksPerFrame of [2, 4, 5, 6]) {
			const phone = new Phone(() => new Game(createTestLand()), 0, page)
			forRange(1, 19, tick => phone.advance(tick, input))
			const truthX: number = Option.getOrThrow(Array.get(phone.live.v, 0)).x
			Option.getOrThrow(phone.live.m.fighter(0)).place.x = truthX + 1.5
			phone.live.read()
			phone.realign(page)
			// First picture must NOT dump all 18 replay steps in one go.
			const est0 = 18 + ticksPerFrame
			phone.play({clock: est0 - 10, estimate: est0, heard: est0, woke: false}, read, Function.constVoid)
			assert.strictEqual(phone.live.m.tick, phone.now)
			assert.isAbove(Math.abs(Option.getOrThrow(Array.get(phone.live.v, 0)).x - truthX), 0.5)
			// Subsequent pictures finish the replay cleanly and restore live to truth even at 20 fps.
			for (const frame of Array.range(1, 12)) {
				const est = 18 + Number.increment(frame) * ticksPerFrame
				phone.play({clock: est - 10, estimate: est, heard: est, woke: false}, read, Function.constVoid)
				assert.strictEqual(phone.live.m.tick, phone.now)
			}
			assert.closeTo(Option.getOrThrow(Array.get(phone.live.v, 0)).x, truthX, 0.05)
		}
		// 2) At 175 Hz (frames with 0 or 1 ticks), live never falls behind phone.now and still finishes replay.
		const fast = new Phone(() => new Game(createTestLand()), 0, page)
		forRange(1, 13, tick => fast.advance(tick, input))
		const fastTruthX: number = Option.getOrThrow(Array.get(fast.live.v, 0)).x
		Option.getOrThrow(fast.live.m.fighter(0)).place.x = fastTruthX + 1.5
		fast.live.read()
		fast.realign(page)
		for (const frame of Array.range(0, 60)) {
			const est = 12 + Math.floor((frame * HZ) / 175)
			fast.play({clock: est - 8, estimate: est, heard: est, woke: false}, read, Function.constVoid)
			assert.strictEqual(fast.live.m.tick, fast.now)
		}
		assert.closeTo(Option.getOrThrow(Array.get(fast.live.v, 0)).x, fastTruthX, 0.05)
		// 3) Direct follow() callers still complete replay.
		const direct = new Phone(() => new Game(createTestLand()), 0, page)
		forRange(1, 15, tick => direct.advance(tick, input))
		const directTruthX: number = Option.getOrThrow(Array.get(direct.live.v, 0)).x
		Option.getOrThrow(direct.live.m.fighter(0)).place.x = directTruthX + 1.5
		direct.live.read()
		direct.realign(page)
		forRange(0, 12, step => {
			direct.follow(15 + step, read)
		})
		assert.closeTo(Option.getOrThrow(Array.get(direct.live.v, 0)).x, directTruthX, 0.05)
	})
})

function findSite(country: Country, options: {readonly shrine: boolean}) {
	const found: {site: ReturnType<Country['site']>} = {site: undefined}
	forRange(-12, 13, i => {
		forRange(-12, 13, j => {
			if (Predicate.isNotUndefined(found.site)) return
			const candidate = country.map.districts.of(i, j)
			if (Predicate.isUndefined(candidate)) return
			if (options.shrine ? candidate.kind === 'shrine' : Option.isNone(SETTLEMENTS[candidate.kind].trial)) {
				found.site = candidate
			}
		})
	})
	return Option.getOrThrow(Option.fromUndefinedOr(found.site))
}

describe('shrine seals', () => {
	it('clears a shrine when a living hero reaches its altar, never for a dead hero, wrong height or non-shrine', () => {
		const country = new Country(Function.constant(1))
		const shrine = findSite(country, {shrine: true})
		const other = findSite(country, {shrine: false})
		const land = country.land(createTestLand())
		const game = new Game(land)

		// Non-shrine site center never clears a seal.
		assert.isTrue(
			game.join(0, Option.some({x: other.x, y: land.floor(other.x, other.z, other.y + 4), yaw: 0, z: other.z}))
		)
		wait(game, 2)
		game.encounter()
		assert.isFalse(game.cleared(other.key))
		assert.deepStrictEqual(game.seals(), [])

		// Farther than 2.3 m horizontal does not clear.
		const me = Option.getOrThrow(game.m.fighter(0))
		me.place.put(shrine.x, shrine.y, shrine.z + 3)
		wait(game, 2)
		game.encounter()
		assert.isFalse(game.cleared(shrine.key))

		// Dead hero right on the altar does not clear.
		me.place.put(shrine.x, shrine.y + 0.83, shrine.z)
		fell(game, 0)
		wait(game, 2)
		game.encounter()
		assert.isFalse(game.cleared(shrine.key))

		// Living hero more than 1.8 m above the altar bed does not clear.
		const high = new Game({
			...land,
			floor: (x: number, z: number, y: number) =>
				Math.hypot(x - shrine.x, z - shrine.z) < 4 ? shrine.y + 2.4 : land.floor(x, z, y)
		})
		assert.isTrue(high.join(0, Option.some({x: shrine.x, y: shrine.y + 2.4, yaw: 0, z: shrine.z})))
		wait(high, 2)
		high.encounter()
		assert.isFalse(high.cleared(shrine.key))

		// Living hero within 2.3 m horizontal and 1.8 m vertical clears the shrine.
		const live = new Game(land)
		assert.isTrue(live.join(0, Option.some({x: shrine.x, y: shrine.y + 0.83, yaw: 0, z: shrine.z})))
		wait(live, 1)
		live.encounter()
		assert.isTrue(live.cleared(shrine.key))
		assert.deepStrictEqual(live.seals(), [shrine.key])
	})

	it('clears a shrine when its guardian falls, never respawns it, and keeps seals through prediction rollback', () => {
		const country = new Country(Function.constant(1))
		const shrine = findSite(country, {shrine: true})
		const land = country.land(createTestLand())
		const game = new Game(land)

		// Approach within encounter radius (24 m) and outside the 8 m no-spawn circle.
		const approach = {
			x: shrine.at.x,
			y: land.floor(shrine.at.x, shrine.at.z + 14, shrine.y + 5),
			yaw: Math.PI,
			z: shrine.at.z + 14
		}
		assert.isTrue(game.join(0, Option.some(approach)))
		game.encounter()
		assert.strictEqual(game.m.on[FRIENDS], 1)
		assert.strictEqual(game.m.grounds[FRIENDS], shrine.key)
		assert.isFalse(game.cleared(shrine.key))

		// The host seals the court. Replaying a simulation page cannot undo the seal.
		fell(game, FRIENDS)
		wait(game, 1)
		game.encounter()
		assert.isTrue(game.cleared(shrine.key))
		assert.deepStrictEqual(game.seals(), [shrine.key])

		const page = new Float64Array(game.size)
		game.save(page)
		assert.isTrue(game.load(page))
		assert.isTrue(game.cleared(shrine.key))
		assert.deepStrictEqual(game.seals(), [shrine.key])

		// Even a wipe does not raise a cleared shrine guardian, and once dissolved it never respawns.
		fell(game, 0)
		wait(game, AID.wipe)
		assert.isTrue(game.v[FRIENDS]?.dead)
		wait(game, HZ * 4)
		forRange(0, 24, () => {
			game.step(makeInputs())
			game.encounter()
		})
		assert.strictEqual(game.m.on[FRIENDS], 0)
		Option.getOrThrow(game.m.fighter(0)).place.put(approach.x, approach.y, approach.z)
		forRange(0, 24, () => {
			game.step(makeInputs())
			game.encounter()
		})
		assert.strictEqual(game.m.on[FRIENDS], 0)
	})

	it('validates safe shrine travel without healing or landing in hazards', () => {
		const country = new Country(Function.constant(1))
		const shrine = findSite(country, {shrine: true})
		const other = findSite(country, {shrine: false})
		const land = country.land(createTestLand())
		const game = new Game(land)

		assert.isTrue(game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0})))
		// Uncleared shrine and non-shrine are refused.
		assert.isFalse(game.travel(0, shrine.key))
		assert.isFalse(game.travel(0, other.key))

		game.syncSeals([shrine.key])
		const hero = Option.getOrThrow(game.m.fighter(0))
		hero.hp = 52
		assert.isTrue(game.travel(0, shrine.key))
		const arrived = Option.getOrThrow(game.m.fighter(0))
		assert.strictEqual(arrived.hp, 52)
		const dist = Math.hypot(arrived.place.x - shrine.x, arrived.place.z - shrine.z)
		assert.isAtLeast(dist, 2.5)
		assert.isAtMost(dist, 16)
		assert.closeTo(arrived.place.y, shrine.y, 1.5)

		fell(game, 0)
		game.read()
		assert.isFalse(game.travel(0, shrine.key))

		// Flooded shrine courtyard refuses travel rather than landing in water.
		const flooded = new Game({...land, water: Function.constant(shrine.y + 10)})
		assert.isTrue(flooded.join(0, Option.some({x: 0, y: shrine.y + 20, yaw: 0, z: 0})))
		flooded.syncSeals([shrine.key])
		assert.isFalse(flooded.travel(0, shrine.key))
	})
})
