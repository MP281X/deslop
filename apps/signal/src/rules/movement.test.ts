import {assert, describe, it} from '@effect/vitest'

import {Array, Function, MutableRef, Number, Option, Struct, pipe} from 'effect'

import {exactAtan2, exactCos, exactHypot, exactSin, exactTan} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {Game} from './game.ts'
import {ENEMY_KINDS, HERO_KIND} from './kinds.ts'
import {STEP_HEIGHT} from './land.ts'
import type {Land, SpawnPoint} from './land.ts'
import {forRange, wrap} from './math.ts'
import {Slab} from './slab.ts'
import {makeBox} from './solid.ts'
import {Quat, UP, Vec} from './vector.ts'
import {WIND_UNIT} from './weather.ts'
import {ActorInput, ENEMIES, FRIENDS, HZ, RINGS, RUN, Word, makeInputs} from './wire.ts'

import {createTestLand, ironRing} from '#test/land.ts'

const ORIGIN: SpawnPoint = {x: 0, y: 0, yaw: 0, z: 0}
// Steps from the start of a dash to the next one's.
const PAUSE = HERO_KIND.handling.dash.pause * HZ

function flatLand(overrides: Partial<Land> = {}) {
	return {...createTestLand(), floor: Function.constant(0), ground: Function.constant(0), near: () => [], ...overrides}
}

function sidehill(x: number) {
	return x * 0.7
}

function pit(x: number, z: number, wide: number) {
	return exactHypot(x, z) < wide ? -6 : 0
}

function stairs(_x: number, z: number) {
	return Math.floor(z / 0.5) * 0.28
}

function stepAll(game: Game, steps: number, input = new ActorInput()) {
	forRange(0, steps, () => {
		game.step([input])
		input.done()
	})
}

function spawnHero(land: Land, start: SpawnPoint = ORIGIN) {
	const game = new Game(land)
	game.join(0, Option.some(start))
	return {game, me: Option.getOrThrow(game.m.fighter(0))}
}

function dropFrom(
	height: number,
	options: {readonly cut?: boolean; readonly roll?: boolean; readonly undying?: boolean} = {}
) {
	const hero = spawnHero(flatLand())
	if (options.undying === true) hero.me.keepAlive(1)
	hero.me.alt = height
	hero.me.start('leap', {t: 0.3})
	const input = new ActorInput()
	forRange(0, 2 * HZ, () => {
		if (hero.me.alt <= 0) return
		if (hero.me.alt < 2.5 && hero.me.alt - hero.me.vy / HZ >= 2.5) {
			if (options.roll === true) input.word = Word.Dodge
			if (options.cut === true) input.word = Word.Cut
		}
		stepAll(hero.game, 1, input)
	})
	return hero.me
}

function ticks(seconds: number) {
	return Number.round(seconds * HZ, 0)
}

function scriptedWord(
	tick: number,
	first: {readonly at: number; readonly word: number},
	second: {readonly at: number; readonly word: number}
) {
	if (tick === first.at) return first.word
	if (tick === second.at) return second.word
	return Word.None
}

describe('run + jump, sprint curve, curbs and ring grapples', () => {
	it('preserves sprint speed and caps instant air redirect to 25 degrees on jump', () => {
		const run = spawnHero(flatLand())
		const input = new ActorInput()
		input.z = RUN
		stepAll(run.game, ticks(0.5), input)
		const takeoffSpeed = exactHypot(run.me.velocity.x, run.me.velocity.z)
		assert.isAbove(takeoffSpeed, 8.5)
		// Turn stick to +X (90 degrees right) right on the jump frame.
		input.x = RUN
		input.z = 0
		input.word = Word.Jump
		stepAll(run.game, 1, input)
		assert.strictEqual(run.me.act.name, 'leap')
		assert.isAbove(run.me.alt, 0)
		const airSpeed = exactHypot(run.me.velocity.x, run.me.velocity.z)
		assert.isAtLeast(airSpeed, takeoffSpeed - 0.35)
		const airYaw = exactAtan2(run.me.velocity.x, run.me.velocity.z)
		assert.closeTo(wrap(airYaw), (25 * Math.PI) / 180, 1e-8)
		// Sprint state survives mid-air leap.
		assert.isAbove(run.me.hurry, 0.9)
	})

	it('ramps auto-sprint smoothly across 300-700 ms and explicit sprint in 320 ms / out 180 ms', () => {
		const run = spawnHero(flatLand())
		const input = new ActorInput()
		input.z = 1
		// At 500 ms auto-sprint is halfway through its 300-700 ms smoothstep (no snap at 700 ms).
		stepAll(run.game, ticks(0.5), input)
		const midSpeed = exactHypot(run.me.velocity.x, run.me.velocity.z)
		assert.isAbove(midSpeed, 5.2)
		assert.isBelow(midSpeed, 6.3)
		stepAll(run.game, ticks(0.4), input)
		assert.closeTo(exactHypot(run.me.velocity.x, run.me.velocity.z), 6.6, 0.15)

		// Explicit sprint reaches 8.9 m/s in 320 ms and exits in 180 ms.
		input.z = RUN
		stepAll(run.game, ticks(0.32) + 2, input)
		assert.strictEqual(run.me.hurry, 1)
		assert.isAbove(exactHypot(run.me.velocity.x, run.me.velocity.z), 8.6)
		input.z = 1
		stepAll(run.game, ticks(0.18) + 2, input)
		assert.strictEqual(run.me.hurry, 0)
	})

	it('stops for a thumb lift but retains the sprint ramp through a short regrip', () => {
		const run = spawnHero(flatLand())
		const input = new ActorInput()
		input.z = RUN
		stepAll(run.game, HZ, input)
		stepAll(run.game, ticks(0.15))
		assert.isBelow(run.me.velocity.z, 0.05)
		stepAll(run.game, 1, input)
		assert.strictEqual(run.me.hurry, 1)
		assert.closeTo(run.me.want.z, 8.9, 0.001)
	})

	it('never drops a buffered jump after a dodge near a non-attacking locked enemy', () => {
		const run = spawnHero(flatLand())
		run.game.join(FRIENDS, Option.some({x: 0, y: 0, yaw: Math.PI, z: 3.5}))
		const input = new ActorInput()
		input.lock = FRIENDS
		input.z = RUN
		input.word = Word.Dodge
		stepAll(run.game, 1, input)
		assert.strictEqual(run.me.act.name, 'dodge')
		assert.isTrue(run.me.wasted)
		// Press jump 40 ms into the wasted dodge; it must fire once the 160 ms lunge completes.
		stepAll(run.game, 5, input)
		input.word = Word.Jump
		stepAll(run.game, 1, input)
		stepAll(run.game, ticks(0.2), input)
		assert.strictEqual(run.me.act.name, 'leap')
		assert.isAbove(run.me.alt, 0.05)
	})

	it('auto-vaults curbs immediately while preserving up to 92% of sprint speed', () => {
		const curb = makeBox({hx: 3, hz: 2, stand: true, x: 0, y0: 0, y1: 0.55, z: 12})
		const run = spawnHero(
			flatLand({
				floor: (x, z, y) => {
					if (curb.covers(x, z) && curb.y1 <= y + 0.35) return curb.y1
					return curb.covers(x, z) ? Infinity : 0
				},
				near: () => [curb]
			})
		)
		const input = new ActorInput()
		input.z = RUN
		const vaultSpeed = MutableRef.make(Infinity)
		forRange(0, ticks(1.8), () => {
			run.game.step([input])
			if (run.me.act.name === 'leap' && run.me.place.z < 10) {
				vaultSpeed.current = Number.min(vaultSpeed.current, exactHypot(run.me.velocity.x, run.me.velocity.z))
			}
		})
		assert.closeTo(vaultSpeed.current, 8.9 * 0.92, 0.25)
		assert.isAbove(run.me.place.z, 10)
		assert.isAbove(run.me.hurry, 0.9)
	})

	it.each([0, 0.45, -0.45, 0.7, -0.7, 'water'] as const)(
		'keeps the boot and shin aligned through a sprint and jump on %s',
		grade => {
			function floor(_x: number, z: number) {
				return grade === 'water' ? 0 : grade * z
			}
			const run = spawnHero(flatLand({floor, ground: floor, water: Function.constant(grade === 'water' ? 0.38 : -1e3)}))
			const input = new ActorInput()
			input.z = RUN
			const normal = new Vec()
			forRange(0, 300, tick => {
				input.word = tick === 185 ? Word.Jump : Word.None
				run.game.step([input])
				for (const leg of run.me.rig.legs) {
					assert.isAbove(normal.turned(leg.foot.turn, UP).y, 0.28)
					assert.isBelow(leg.shin.turn.angle(leg.foot.turn), 1.12)
				}
			})
		}
	)

	it('keeps roll and twist separate from heel lift when turning on a sidehill', () => {
		const run = spawnHero(flatLand({floor: sidehill, ground: sidehill}))
		const input = new ActorInput()
		const ankle = new Quat()
		const up = new Vec()
		forRange(0, 350, tick => {
			const heading = Math.floor(tick / 87) * 1.78
			input.x = RUN * Math.sin(heading)
			input.z = RUN * Math.cos(heading)
			input.word = tick === 60 ? Word.Jump : Word.None
			run.game.step([input])
			for (const leg of run.me.rig.legs) {
				ankle.product(ankle.inverse(leg.shin.turn), leg.foot.turn)
				assert.isBelow(Math.abs(ankle.y / ankle.w), 0.22)
				assert.isBelow(Math.abs(up.turned(ankle, UP).x), 0.38)
				assert.isAbove(up.turned(leg.foot.turn, UP).y, 0)
			}
		})
	})

	it('climbs stairs without lifting the pelvis by a whole riser in a tick', () => {
		const run = spawnHero(flatLand({floor: stairs, ground: stairs}))
		const input = new ActorInput()
		input.z = RUN
		stepAll(run.game, 2, input)
		const pelvis = run.me.rig.pelvis.at
		forRange(0, HZ, () => {
			const y: number = pelvis.y
			run.game.step([input])
			assert.isBelow(Math.abs(pelvis.y - y), 0.08)
		})
		assert.isAbove(run.me.place.y, 1)
	})

	it.each(['first', 'light', 'ring'] as const)('cuts on the arrival tick after a long %s pull and replay', target => {
		const land = flatLand({rings: [ironRing([0, 1.45, 119], [0, 0, 120])]})
		const run = spawnHero(land)
		run.game.m.manner = 'still'
		const ring = target === 'ring'
		if (!ring) {
			run.game.join(FRIENDS, Option.some({...ORIGIN, yaw: Math.PI, z: 99.9}), {
				ground: -1,
				kind: target === 'light' ? 1 : 0,
				nth: 0
			})
		}
		const input = new ActorInput()
		input.word = Word.Hook
		input.who = ring ? RINGS : FRIENDS
		assert.isTrue(run.me.hook.reaches(input.who))
		// Attack on the very next tick, before the hook has even bitten.
		stepAll(run.game, 1, input)
		assert.isTrue(run.me.hook.closing)
		input.word = Word.Cut
		stepAll(run.game, 1, input)
		assert.isTrue(run.me.hook.closing)
		const page = new Float64Array(run.game.size)
		run.game.save(page)
		const replay = new Game(land)
		assert.isTrue(replay.load(page))
		const moving = target === 'light' ? Option.getOrThrow(run.game.m.fighter(FRIENDS)) : run.me
		const peak = MutableRef.make(0)
		const duration = MutableRef.make(0)
		forRange(0, 3 * HZ, () => {
			if (!run.me.hook.closing) return
			duration.current += 1
			assert.isFalse(run.me.act.def.cuts)
			run.game.step([input])
			replay.step([input])
			peak.current = Number.max(peak.current, moving.velocity.length())
		})
		assert.isAbove(peak.current, 48)
		if (ring) assert.closeTo(duration.current / HZ, 2.5, 0.15)
		assert.strictEqual(run.me.act.name, ring ? 'cut1' : 'cut3')
		assert.strictEqual(run.me.alt, 0)
		const copy = new Float64Array(replay.size)
		run.game.save(page)
		replay.save(copy)
		assert.deepStrictEqual(page, copy)
		if (!ring) {
			const foe = Option.getOrThrow(run.game.m.fighter(FRIENDS))
			stepAll(run.game, 60)
			assert.isBelow(foe.hp, foe.full)
		}
	})

	it('checks the far end of the throw and accepts an attack immediately after landing', () => {
		const ring = ironRing([0, 1.45, 37], [0, 0, 38])
		const wall = makeBox({hx: 15, hz: 0.02, stand: false, x: 0, y0: 0, y1: 8, z: 33})
		const blocked = spawnHero(flatLand({near: (_x, z, r) => (z + r >= wall.z0 ? [wall] : []), rings: [ring]}))
		assert.isFalse(blocked.me.hook.reaches(RINGS))
		const run = spawnHero(flatLand({rings: [ring]}))
		const input = new ActorInput()
		input.word = Word.Hook
		input.who = RINGS
		stepAll(run.game, 1, input)
		forRange(0, 2 * HZ, () => {
			if (run.me.act.hauls) run.game.step([input])
		})
		assert.closeTo(run.me.place.z, 38, 0.001)
		input.word = Word.Cut
		run.game.step([input])
		assert.strictEqual(run.me.act.name, 'cut1')
	})

	it('flows from a ring grapple straight into 8.9 m/s sprint', () => {
		// Hold forward through arrival.
		const flow = spawnHero(createTestLand(), {x: 2.5, y: createTestLand().floor(2.5, 22, 9), yaw: 0, z: 22})
		const input = new ActorInput()
		input.z = RUN
		input.word = Word.Hook
		input.who = RINGS
		stepAll(flow.game, 1, input)
		const arrivedSpeed = MutableRef.make(0)
		const arrivedHurry = MutableRef.make(0)
		forRange(0, 150, () => {
			const wasHaul: boolean = flow.me.act.hauls
			flow.game.step([input])
			if (wasHaul && !flow.me.act.hauls) {
				arrivedSpeed.current = exactHypot(flow.me.velocity.x, flow.me.velocity.z)
				arrivedHurry.current = flow.me.hurry
			}
		})
		assert.isAbove(arrivedSpeed.current, 8.4)
		assert.strictEqual(arrivedHurry.current, 1)
	})

	it.each([120, 250, 270])('keeps a vault requested at tick %i through cruise or braking', at => {
		const run = spawnHero(flatLand({rings: [ironRing([0, 1.45, 119], [0, 0, 120])]}))
		const input = new ActorInput()
		input.word = Word.Hook
		input.who = RINGS
		stepAll(run.game, at, input)
		assert.isTrue(run.me.hook.fixed)
		input.word = Word.Jump
		stepAll(run.game, 1, input)
		forRange(0, HZ, () => {
			if (run.me.hook.fixed) run.game.step([input])
		})
		assert.strictEqual(run.me.act.name, 'leap')
		assert.isAbove(run.me.velocity.z, 16)
		assert.isAbove(run.me.vy, 6)
		if (at === 120) assert.isBelow(run.me.place.z, 60)
		stepAll(run.game, ticks(0.35))
		assert.isAbove(run.me.velocity.z, 15)
	})

	it('launches off the ring lip on one buffered jump, including after a rewind', () => {
		const vault = spawnHero(createTestLand(), {x: 2.5, y: createTestLand().floor(2.5, 22, 9), yaw: 0, z: 22})
		const vInput = new ActorInput()
		vInput.z = RUN
		vInput.word = Word.Hook
		vInput.who = RINGS
		stepAll(vault.game, 1, vInput)
		forRange(0, HZ, () => {
			if (vault.me.hook.waits || vault.me.hook.course.left > 2.2) vault.game.step([vInput])
		})
		assert.isTrue(vault.me.hook.fixed)
		vInput.word = Word.Jump
		stepAll(vault.game, 1, vInput)
		const page = new Float64Array(vault.game.size)
		vault.game.save(page)
		const replay = new Game(createTestLand())
		assert.isTrue(replay.load(page))
		forRange(0, HZ, () => {
			if (vault.me.hook.fixed) {
				vault.game.step([vInput])
				replay.step([vInput])
			}
		})
		assert.strictEqual(vault.me.act.name, 'leap')
		assert.isAbove(vault.me.vy, 6.5)
		const copy = new Float64Array(replay.size)
		vault.game.save(page)
		replay.save(copy)
		assert.deepStrictEqual(page, copy)
	})

	it('stops at arm’s length as an enemy closes during a grapple', () => {
		const foeFight = spawnHero(flatLand())
		foeFight.game.join(FRIENDS, Option.some({x: 0, y: 0, yaw: Math.PI, z: 10}))
		const foe = Option.getOrThrow(foeFight.game.m.fighter(FRIENDS))
		const fInput = new ActorInput()
		fInput.word = Word.Hook
		fInput.who = FRIENDS
		stepAll(foeFight.game, 1, fInput)
		forRange(0, HZ, () => {
			if (foeFight.me.act.hauls) foeFight.game.step([fInput])
		})
		assert.isFalse(foeFight.me.act.hauls)
		assert.closeTo(foeFight.me.place.distance(foe.place), 2.3, 0.15)
		assert.strictEqual(foeFight.me.velocity.z, 0)
	})
})

// The most speed in four seconds of a sprint, jumping when asked to.
function speedAfter(asks: (me: Fighter, tick: number) => boolean) {
	const run = spawnHero(createTestLand(), {x: 0, y: 0, yaw: 0, z: -40})
	const input = new ActorInput()
	input.z = RUN
	const top = {speed: 0}
	forRange(0, 4 * HZ, tick => {
		input.word = tick > HZ && asks(run.me, tick) ? Word.Jump : Word.None
		run.game.step([input])
		top.speed = Number.max(top.speed, run.me.velocity.length())
	})
	return top.speed
}

describe('platforming forgiveness and combat fairness', () => {
	it('grants 90 ms natural walk-off coyote time without permitting double jumps', () => {
		const land = createTestLand()
		const run = spawnHero(land, {x: 0, y: land.floor(0, 34, 9), yaw: 0, z: 34})
		const input = new ActorInput()
		input.z = 1
		// Walk off the cliff edge.
		forRange(0, HZ, () => {
			if (run.me.alt <= 0) run.game.step([input])
		})
		assert.isAbove(run.me.coyote, 0.07)
		// Wait 60 ms (still within 90 ms coyote window) then jump.
		const edge: number = run.me.place.z
		stepAll(run.game, ticks(0.06), input)
		assert.isAbove(run.me.place.z, edge + 0.2)
		input.word = Word.Jump
		stepAll(run.game, 1, input)
		assert.isAbove(run.me.vy, 5.5)
		assert.strictEqual(run.me.coyote, 0)
		// Mid-air second jump must be refused (no double jump).
		stepAll(run.game, 10, input)
		const vyBefore: number = run.me.vy
		input.word = Word.Jump
		stepAll(run.game, 1, input)
		assert.isBelow(run.me.vy, vyBefore)
	})

	it('carries a sprint on faster from jump to jump in rhythm, and not for a hammered press', () => {
		const sprint = speedAfter(Function.constFalse)
		const rhythm = speedAfter(me => me.alt <= 0)
		const hammered = speedAfter((_, tick) => tick % 10 === 0)
		assert.isAbove(rhythm, sprint * 1.1)
		assert.isBelow(hammered, sprint * 1.02)
	})

	it.each([0.8, 2.5, 3.6])(
		'lets who has pushed every way in vain out of a pit of %d m, but nobody who leans on its wall',
		wide => {
			const hero = spawnHero(
				flatLand({
					floor: (x, z, y) => (pit(x, z, wide) > y ? Infinity : pit(x, z, wide)),
					ground: (x, z) => pit(x, z, wide)
				}),
				Struct.assign(ORIGIN, {x: 5})
			)
			stepAll(hero.game, HZ)
			hero.me.place.put(0, -6, 0)
			const input = new ActorInput()
			function push(eighth: number) {
				input.x = RUN * exactSin((eighth * Math.PI) / 4)
				input.z = RUN * exactCos((eighth * Math.PI) / 4)
				stepAll(hero.game, 2 * HZ, input)
			}
			forRange(0, 8, () => {
				push(0)
			})
			assert.closeTo(hero.me.place.y, -6, 0.01)
			forRange(1, 8, push)
			assert.closeTo(hero.me.place.y, 0, 0.01)
		}
	)

	it('honours a 100 ms pre-landing jump buffer and distinguishes short-hop from held apex hang', () => {
		// Short-hop vs held jump height
		const held = spawnHero(flatLand())
		const short = spawnHero(flatLand())
		const hIn = new ActorInput()
		const sIn = new ActorInput()
		hIn.word = Word.Jump
		sIn.word = Word.Jump
		stepAll(held.game, 1, hIn)
		stepAll(short.game, 1, sIn)
		const heldPeak = MutableRef.make(0)
		const shortPeak = MutableRef.make(0)
		forRange(0, HZ, tick => {
			if (tick === 5) sIn.word = Word.Let
			held.game.step([hIn])
			short.game.step([sIn])
			hIn.done()
			sIn.done()
			if (held.me.alt > heldPeak.current) heldPeak.current = held.me.alt
			if (short.me.alt > shortPeak.current) shortPeak.current = short.me.alt
		})
		assert.isAbove(heldPeak.current, shortPeak.current + 0.2)

		// Pre-landing 100 ms jump buffer fires on touchdown
		const buf = spawnHero(flatLand())
		buf.me.alt = 0.55
		buf.me.vy = -8
		buf.me.start('leap', {t: 0.4})
		const bIn = new ActorInput()
		bIn.word = Word.Jump
		stepAll(buf.game, 1, bIn)
		const rejumped = MutableRef.make(false)
		forRange(0, 20, () => {
			buf.game.step([bIn])
			if (buf.me.vy > 5.5) rejumped.current = true
		})
		assert.isTrue(rejumped.current)

		const early = spawnHero(flatLand())
		early.me.alt = 0.94
		early.me.vy = -6
		early.me.start('leap', {t: 0.4})
		bIn.word = Word.Jump
		stepAll(early.game, 24, bIn)
		assert.strictEqual(early.me.alt, 0)
		assert.isFalse(early.me.act.on)
	})

	it('never toe-catches on a smooth incline', () => {
		const run = spawnHero(flatLand({floor: (_x, z) => z * 0.35, ground: (_x, z) => z * 0.35}))
		const input = new ActorInput()
		input.z = RUN
		stepAll(run.game, 60, input)
		input.word = Word.Jump
		forRange(0, HZ, () => {
			run.game.step([input])
			input.done()
			assert.isFalse(run.me.toeCaught)
		})
	})

	it('executes a one-shot airborne ledge toe-catch without chaining', () => {
		const ledge = makeBox({hx: 2, hz: 2, stand: true, x: 0, y0: 0, y1: 1.4, z: 3})
		const run = spawnHero(
			flatLand({
				floor: (x, z, y) => {
					if (ledge.covers(x, z) && ledge.y1 <= y + 0.35) return ledge.y1
					return ledge.covers(x, z) ? Infinity : 0
				},
				near: () => [ledge]
			}),
			{x: 0, y: 0, yaw: 0, z: 0.6}
		)
		// Place hero mid-leap just below the 1.4 m lip moving forward into it.
		run.me.alt = 1.15
		run.me.vy = 0.4
		run.me.velocity.z = 3.5
		run.me.start('leap', {t: 0.25})
		const input = new ActorInput()
		input.z = 1
		stepAll(run.game, 4, input)
		assert.isTrue(run.me.toeCaught)
		assert.isAbove(run.me.vy, 2.5)
	})

	it('allows buffered dodge roll-out from hard falls while respecting the 900 ms dash cooldown', () => {
		const roll = spawnHero(flatLand())
		roll.me.alt = 0.45
		roll.me.vy = -12
		roll.me.velocity.z = 6
		roll.me.start('leap', {t: 0.5})
		const rIn = new ActorInput()
		rIn.z = 1
		rIn.word = Word.Dodge
		stepAll(roll.game, 1, rIn)
		stepAll(roll.game, 12, rIn)
		assert.strictEqual(roll.me.act.name, 'dodge')
		assert.isAbove(roll.me.pause, PAUSE - 15)

		// Without dodge, hard fall triggers thud and slashes speed to 25%.
		const thud = spawnHero(flatLand())
		thud.me.alt = 0.45
		thud.me.vy = -12
		thud.me.velocity.z = 6
		thud.me.start('leap', {t: 0.5})
		stepAll(thud.game, 12)
		assert.strictEqual(thud.me.act.name, 'thud')
		rIn.word = Word.Dodge
		stepAll(thud.game, 1, rIn)
		assert.strictEqual(thud.me.act.name, 'thud')
		assert.isBelow(Math.abs(thud.me.velocity.z), 2)
	})

	it('uses a 180 ms combo queue instead of 450 ms with strict cancel cut-points', () => {
		// Early mash (at t = 0.04s, >250ms before cut1 next=0.30s) must expire before next.
		const early = spawnHero(flatLand())
		const eIn = new ActorInput()
		eIn.word = Word.Cut
		stepAll(early.game, 1, eIn)
		stepAll(early.game, 5, eIn)
		eIn.word = Word.Cut
		stepAll(early.game, 1, eIn)
		stepAll(early.game, ticks(0.42), eIn)
		assert.notStrictEqual(early.me.act.name, 'cut2')

		// Intentional press within 180 ms of whiffed cut1 cancel cut-point (0.40s) at t=0.25s chains cleanly into cut2.
		const timely = spawnHero(flatLand())
		const tIn = new ActorInput()
		tIn.word = Word.Cut
		stepAll(timely.game, 1, tIn)
		stepAll(timely.game, ticks(0.25), tIn)
		tIn.word = Word.Cut
		stepAll(timely.game, 1, tIn)
		const sawCut2 = MutableRef.make(false)
		forRange(0, ticks(0.35), () => {
			timely.game.step([tIn])
			if (timely.me.act.name === 'cut2') sawCut2.current = true
		})
		assert.isTrue(sawCut2.current)
	})
})

describe('five physical surfaces and combat-neutral fade', () => {
	it('scales shallow-water drag (ankle to knee), stride weight and knee-deep jump height', () => {
		const dry = spawnHero(flatLand())
		const ankle = spawnHero(flatLand({water: Function.constant(0.1)}))
		const knee = spawnHero(flatLand({water: Function.constant(0.6)}))
		const input = new ActorInput()
		input.z = RUN
		for (const one of [dry, ankle, knee]) stepAll(one.game, HZ, input)
		const drySpeed = exactHypot(dry.me.velocity.x, dry.me.velocity.z)
		const ankleSpeed = exactHypot(ankle.me.velocity.x, ankle.me.velocity.z)
		const kneeSpeed = exactHypot(knee.me.velocity.x, knee.me.velocity.z)
		assert.isBelow(ankleSpeed / drySpeed, 0.9)
		assert.isAbove(ankleSpeed / drySpeed, 0.8)
		assert.isBelow(kneeSpeed / drySpeed, 0.61)
		assert.isAbove(kneeSpeed / drySpeed, 0.55)
		assert.isAbove(knee.me.feet.stride, dry.me.feet.stride)

		// Knee-deep jump is lower than dry jump.
		const jumpIn = new ActorInput()
		jumpIn.word = Word.Jump
		stepAll(dry.game, 1, jumpIn)
		jumpIn.word = Word.Jump
		stepAll(knee.game, 1, jumpIn)
		assert.isBelow(knee.me.vy, dry.me.vy - 0.5)
	})

	it('reduces pivot braking grip by 15% on rain-wet stone out of combat', () => {
		const dry = spawnHero(flatLand())
		const wet = spawnHero(flatLand())
		wet.game.sky.rain = 1
		const run = new ActorInput()
		run.z = RUN
		stepAll(dry.game, HZ, run)
		stepAll(wet.game, HZ, run)
		// Reverse direction sharply and measure speed remaining after 60 ms of braking.
		const reverse = new ActorInput()
		reverse.z = -1
		stepAll(dry.game, 7, reverse)
		stepAll(wet.game, 7, reverse)
		assert.isAbove(wet.me.velocity.z, dry.me.velocity.z + 0.1)
	})

	it('keeps 3D sprint travel below flat speed on 30 to 45 degree climbs', () => {
		const input = new ActorInput()
		input.z = RUN
		function run(grade: number) {
			function floor(_x: number, z: number) {
				return grade * z
			}
			const hero = spawnHero(flatLand({floor, ground: floor}))
			stepAll(hero.game, HZ, input)
			const y: number = hero.me.place.y
			const z: number = hero.me.place.z
			stepAll(hero.game, HZ, input)
			return exactHypot(hero.me.place.y - y, hero.me.place.z - z)
		}
		const flat = run(0)
		for (const grade of [0.58, 0.84, 1]) {
			const speed = run(grade)
			assert.isAbove(speed, flat * 0.65)
			assert.isBelow(speed, flat * 0.95)
		}
	})

	it('scales drop damage, allowing a last-moment roll but not a cliff escape', () => {
		assert.strictEqual(dropFrom(4.8).hp, 100)
		const hard = dropFrom(9)
		assert.isBelow(hard.hp, dropFrom(7).hp)
		assert.isAbove(dropFrom(9, {roll: true}).hp, hard.hp)
		assert.strictEqual(dropFrom(18).act.name, 'die')
		assert.isTrue(dropFrom(18, {cut: true}).dead)
		assert.isTrue(dropFrom(18, {roll: true}).dead)
		assert.strictEqual(dropFrom(18, {undying: true}).hp, 1)
	})

	it('keeps a Dev foe after replacing the farthest of full wild foes on a steep slope', () => {
		const game = spawnHero(flatLand({floor: (_x, z) => 0.95 * z, ground: (_x, z) => 0.95 * z})).game
		forRange(0, ENEMIES, i => {
			game.join(FRIENDS + i, Option.some({...ORIGIN, x: 140 + i * 10}), {ground: 2 + i, kind: 0, nth: 0})
		})
		game.spawnAhead(0, 'first')
		assert.strictEqual(game.m.grounds[FRIENDS + Number.decrement(ENEMIES)], -1)
		assert.strictEqual(game.m.grounds[FRIENDS + ENEMIES - 2], ENEMIES)
		const foe = Option.getOrThrow(game.m.fighter(FRIENDS + Number.decrement(ENEMIES)))
		assert.isBelow(exactHypot(foe.place.x, foe.place.z), 10)
		game.m.manner = 'guard'
		stepAll(game, HZ)
		assert.isTrue(foe.guarding)
		assert.strictEqual(foe.want.length(), 0)
		game.m.manner = 'fight'
		stepAll(game, 1)
		assert.isFalse(foe.guarding)
	})

	it('slows uphill climbs (-15%) and boosts downhill surf (+10-12%) with crest-jump carry', () => {
		const slope = flatLand({floor: (_x, z) => z * 0.45, ground: (_x, z) => z * 0.45})
		const up = spawnHero(slope, {x: 0, y: 0, yaw: 0, z: 0})
		const down = spawnHero(slope, {x: 0, y: 0, yaw: Math.PI, z: 0})
		const flat = spawnHero(flatLand())
		const upIn = new ActorInput()
		upIn.z = RUN
		const downIn = new ActorInput()
		downIn.z = -RUN
		stepAll(up.game, HZ, upIn)
		stepAll(down.game, HZ, downIn)
		stepAll(flat.game, HZ, upIn)
		const flatSpeed = exactHypot(flat.me.velocity.x, flat.me.velocity.z)
		const upSpeed = exactHypot(up.me.velocity.x, up.me.velocity.z)
		const downSpeed = exactHypot(down.me.velocity.x, down.me.velocity.z)
		assert.closeTo((upSpeed * exactHypot(1, 0.45)) / flatSpeed, 0.85, 0.04)
		assert.isAtLeast(downSpeed / flatSpeed, 1.09)
		assert.isAtMost(downSpeed / flatSpeed, 1.13)

		// Crest-jump carry gives slightly higher vertical takeoff when jumping out of an uphill climb.
		const jumpIn = new ActorInput()
		jumpIn.z = RUN
		jumpIn.word = Word.Jump
		stepAll(up.game, 1, jumpIn)
		jumpIn.word = Word.Jump
		stepAll(flat.game, 1, jumpIn)
		assert.isAbove(up.me.vy, flat.me.vy + 0.15)
	})

	it('gives +1.5 m/s soft landing forgiveness on sand/earth and snappier dry-stone start-up', () => {
		const sand = spawnHero(flatLand({surface: Function.constant('sand')}))
		const stone = spawnHero(flatLand({surface: Function.constant('stone')}))
		// 12.3 m/s fall triggers thud on stone (>11.6) but lands cleanly on sand (<13.1).
		sand.me.alt = 0.08
		sand.me.vy = -12.3
		sand.me.start('leap', {t: 0.4})
		stone.me.alt = 0.08
		stone.me.vy = -12.3
		stone.me.start('leap', {t: 0.4})
		stepAll(sand.game, 4)
		stepAll(stone.game, 4)
		assert.notStrictEqual(sand.me.act.name, 'thud')
		assert.strictEqual(stone.me.act.name, 'thud')

		// Dry stone starts up faster than soft sand over the first 40 ms.
		const sStart = spawnHero(flatLand({surface: Function.constant('sand')}))
		const rStart = spawnHero(flatLand({surface: Function.constant('stone')}))
		const go = new ActorInput()
		go.z = 1
		stepAll(sStart.game, 5, go)
		stepAll(rStart.game, 5, go)
		assert.isAbove(
			exactHypot(rStart.me.velocity.x, rStart.me.velocity.z),
			exactHypot(sStart.me.velocity.x, sStart.me.velocity.z)
		)
	})

	it('applies subtle +/-5% tailwind/headwind on exposed cliffs with zero lateral push', () => {
		const windy = flatLand({exposure: Function.constant(1), wind: Function.constant(1)})
		const tail = spawnHero(windy)
		const head = spawnHero(windy)
		const cross = spawnHero(windy)
		const tIn = new ActorInput()
		tIn.x = WIND_UNIT.x * RUN
		tIn.z = WIND_UNIT.z * RUN
		const hIn = new ActorInput()
		hIn.x = -WIND_UNIT.x * RUN
		hIn.z = -WIND_UNIT.z * RUN
		const cIn = new ActorInput()
		cIn.x = -WIND_UNIT.z * RUN
		cIn.z = WIND_UNIT.x * RUN
		stepAll(tail.game, HZ, tIn)
		stepAll(head.game, HZ, hIn)
		stepAll(cross.game, HZ, cIn)
		const tailSpeed = exactHypot(tail.me.velocity.x, tail.me.velocity.z)
		const headSpeed = exactHypot(head.me.velocity.x, head.me.velocity.z)
		assert.closeTo(tailSpeed / headSpeed, 1.05 / 0.95, 0.025)
		// Crosswind produces zero lateral drift along the wind vector.
		const lateralDrift = cross.me.place.x * WIND_UNIT.x + cross.me.place.z * WIND_UNIT.z
		assert.closeTo(lateralDrift, 0, 1e-4)
	})

	it('fades every surface, slope, rain and wind modifier smoothly to neutral under lock-on', () => {
		const run = spawnHero(
			flatLand({
				exposure: Function.constant(1),
				floor: (_x, z) => z * 0.4,
				ground: (_x, z) => z * 0.4,
				water: Function.constant(0.55),
				wind: Function.constant(1)
			})
		)
		run.game.sky.rain = 1
		run.game.join(FRIENDS, Option.some({x: 0, y: 0, yaw: Math.PI, z: 8}))
		const input = new ActorInput()
		input.lock = FRIENDS
		input.z = RUN
		stepAll(run.game, HZ, input)
		assert.strictEqual(run.me.envBlend, 0)
		// Under lock-on, speed matches neutral flat dry sprint (no sluggish water/uphill drag or wind exploit).
		const neutral = spawnHero(flatLand())
		neutral.game.join(FRIENDS, Option.some({x: 0, y: 0, yaw: Math.PI, z: 8}))
		stepAll(neutral.game, HZ, input)
		assert.closeTo(
			exactHypot(run.me.velocity.x, run.me.velocity.z) * exactHypot(1, 0.4),
			exactHypot(neutral.me.velocity.x, neutral.me.velocity.z),
			0.15
		)
	})

	it('serializes all new movement and environment state bit-identically across rollback', () => {
		const land = flatLand({
			exposure: Function.constant(0.8),
			floor: (_x, z) => (z < 6 ? 2 + z * 0.2 : 0),
			ground: (_x, z) => (z < 6 ? 2 + z * 0.2 : 0),
			surface: Function.constant('sand'),
			water: Function.constant(0.25),
			wind: Function.constant(0.9)
		})
		const [a, b] = [new Game(land), new Game(land)]
		a.sky.rain = 0.8
		a.join(0, Option.some({x: 0, y: 2, yaw: 0, z: 3}))
		const asked = makeInputs()
		const input = Option.getOrThrow(Array.head(asked))
		input.z = RUN
		forRange(0, 80, tick => {
			input.word = scriptedWord(tick, {at: 40, word: Word.Jump}, {at: 50, word: Word.Let})
			a.step(asked)
		})
		const page = new Float64Array(a.size)
		const copy = new Float64Array(a.size)
		a.save(page)
		assert.isTrue(b.load(page))
		forRange(0, 120, tick => {
			input.word = scriptedWord(tick, {at: 20, word: Word.Dodge}, {at: 60, word: Word.Jump})
			a.step(asked)
			b.step(asked)
		})
		a.save(page)
		b.save(copy)
		assert.deepStrictEqual(page, copy)
	})
})

it.each([-0.4, 0, 0.4])('brakes without both feet ahead of the hips or a foot that jumps, on a grade of %s', grade => {
	function slope(_x: number, z: number) {
		return z * grade
	}
	const hero = spawnHero(flatLand({floor: slope, ground: slope, water: Function.constant(-1000)}))
	const input = new ActorInput()
	forRange(0, 6 * HZ, tick => {
		input.z = tick % 240 < 120 ? RUN : 0.3
		const [a, b] = hero.me.rig.legs
		const was = [new Vec().set(a.foot.at), new Vec().set(b.foot.at)] as const
		hero.game.step([input])
		assert.isBelow(Number.max(was[0].distance(a.foot.at), was[1].distance(b.foot.at)), 0.24)
		if (hero.me.velocity.z < 0.6) return
		assert.isBelow(Number.min(a.foot.at.z, b.foot.at.z) - hero.me.rig.pelvis.at.z, 0.03)
	})
})

describe('enemy death grounding on 25-degree slopes', () => {
	const RAD = Math.PI / 180
	const SLOPE_TAN = exactTan(25 * RAD)
	const COS_SLOPE = exactCos(25 * RAD)

	function slopeHeight(_x: number, z: number) {
		return z * SLOPE_TAN
	}

	function slope25(overrides: Partial<Land> = {}) {
		return {
			...createTestLand(),
			floor: (x, z, y) => {
				const base = slopeHeight(x, z)
				return base > y + STEP_HEIGHT ? Infinity : base
			},
			ground: slopeHeight,
			near: () => [],
			water: () => -Infinity,
			...overrides
		} satisfies Land
	}

	function perpClearance(point: Vec) {
		return (point.y - point.z * SLOPE_TAN) * COS_SLOPE
	}

	function cageClearance(
		rig: {
			readonly build: {readonly cage: Option.Option<{readonly at: Vec; readonly half: Vec}>}
			readonly chest: {readonly point: (out: Vec, x: number, y: number, z: number) => Vec; readonly turn: Quat}
			readonly normal: Vec
		},
		scratch: Vec,
		localNormal: Vec
	) {
		return Option.match(rig.build.cage, {
			onNone: Function.constant(Infinity),
			onSome: cage => {
				rig.chest.point(scratch, cage.at.x, cage.at.y, cage.at.z)
				localNormal.unturned(rig.chest.turn, rig.normal)
				const reach =
					cage.half.y * Math.abs(localNormal.y) + exactHypot(cage.half.x * localNormal.x, cage.half.z * localNormal.z)
				return perpClearance(scratch) - reach
			}
		})
	}

	it('collapses every enemy kind smoothly along 25-degree slopes without clipping, floating or upright snap', () => {
		const land = slope25()
		const cases = Array.cartesianWith(
			Array.range(0, Number.decrement(ENEMY_KINDS.length)),
			Array.cartesianWith([1, -1], [0, Math.PI, Math.PI / 2, -Math.PI / 2], (frontDot, yaw) => ({frontDot, yaw})),
			(kindIdx, way) => ({...way, kindIdx})
		)
		const corners = Array.cartesianWith(
			[-1.04, 1.04],
			Array.cartesianWith([-1.42, 1.42], [-0.19, 0.36], (y, z) => ({y, z})),
			(x, edge) => new Vec(x, edge.y, edge.z)
		)
		const scratch = new Vec()
		const localNormal = new Vec()
		for (const one of cases) {
			const kind = ENEMY_KINDS[one.kindIdx] ?? ENEMY_KINDS[0]
			const game = new Game(land)
			game.m.manner = 'still'
			game.join(0, Option.some({x: 10, y: land.ground(10, 0), yaw: 0, z: 0}))
			game.join(FRIENDS, Option.some({x: 0, y: land.ground(0, 0), yaw: one.yaw, z: 0}), {
				ground: 0,
				kind: one.kindIdx,
				nth: 0
			})
			const foe = Option.getOrThrow(game.m.fighter(FRIENDS))
			const input = new ActorInput()
			stepAll(game, ticks(0.5), input)
			foe.hp = 0
			foe.suffer({
				as: Option.none(),
				dir: new Vec(exactSin(one.yaw) * one.frontDot, 0, exactCos(one.yaw) * one.frontDot),
				height: 0.6,
				power: 4.5,
				side: 1,
				up: 0,
				wear: 30
			})
			const bounds = {along: 0, minBone: Infinity, minCage: Infinity, minSlab: Infinity, minSolid: Infinity}
			forRange(0, ticks(2), () => {
				game.step([input])
				assert.strictEqual(foe.act.name, 'die')
				assert.isAtLeast(foe.ground.along, bounds.along - 1e-6)
				bounds.along = foe.ground.along
				for (const bone of foe.rig.bones) {
					bounds.minBone = Number.min(bounds.minBone, perpClearance(bone.at))
				}
				for (const part of foe.rig.solid()) {
					bounds.minSolid = Number.min(
						bounds.minSolid,
						Number.min(perpClearance(part.a), perpClearance(part.b)) - part.radius
					)
				}
				bounds.minCage = Number.min(bounds.minCage, cageClearance(foe.rig, scratch, localNormal))
				if (foe.blade instanceof Slab) {
					const blade: Slab = foe.blade
					for (const corner of corners) {
						const at = scratch.set(corner).turn(blade.turn).add(blade.held)
						bounds.minSlab = Number.min(bounds.minSlab, perpClearance(at))
					}
				}
			})
			assert.isAtLeast(bounds.minBone, -0.05, `${kind.name} bone clipped`)
			assert.isAtLeast(bounds.minSolid, -0.035, `${kind.name} solid clipped`)
			assert.isAtLeast(bounds.minCage, -0.035, `${kind.name} cage clipped`)
			assert.isAtLeast(bounds.minSlab, -0.01, `${kind.name} slab clipped`)
			assert.isAtLeast(foe.ground.along, 0.99, `${kind.name} failed to align to slope`)
			if (!kind.glides) {
				assert.isTrue(foe.feet.left.down && foe.feet.right.down, `${kind.name} feet did not settle`)
			}
			const restSurf = Number.min(
				pipe(
					foe.rig.solid(),
					Array.take(4),
					Array.reduce(Infinity, (low, part) =>
						Number.min(low, Number.min(perpClearance(part.a), perpClearance(part.b)) - part.radius)
					)
				),
				cageClearance(foe.rig, scratch, localNormal)
			)
			assert.isAtMost(restSurf, 0.04, `${kind.name} floated at rest`)
		}
	})

	it('never snaps an already fallen, kneeling, airborne or water-bound dying enemy upright', () => {
		const land = slope25()
		const up = new Vec()
		for (const kindIdx of Array.range(0, Number.decrement(ENEMY_KINDS.length))) {
			const kind = ENEMY_KINDS[kindIdx] ?? ENEMY_KINDS[0]
			for (const elapsed of [0.15, 0.2, 0.25, 0.29, 0.9]) {
				const game = new Game(land)
				game.m.manner = 'still'
				game.join(0, Option.some({x: 10, y: land.ground(10, 0), yaw: 0, z: 0}))
				game.join(FRIENDS, Option.some({x: 0, y: land.ground(0, 0), yaw: 0, z: 0}), {ground: 0, kind: kindIdx, nth: 0})
				const foe = Option.getOrThrow(game.m.fighter(FRIENDS))
				const input = new ActorInput()
				stepAll(game, ticks(0.25), input)
				foe.start('fall')
				stepAll(game, ticks(elapsed), input)
				const pelBefore = perpClearance(foe.rig.pelvis.at)
				foe.hp = 0
				foe.suffer({as: Option.none(), dir: new Vec(0, 0, 1), height: 0.3, power: 3.5, side: 1, up: 0, wear: 20})
				forRange(0, ticks(1.5), () => {
					game.step([input])
					assert.strictEqual(foe.act.name, 'die')
					assert.isBelow(perpClearance(foe.rig.pelvis.at), pelBefore + 0.25 * foe.k, `${kind.name} snapped upright`)
					assert.isBelow(up.turned(foe.rig.chest.turn, UP).y, 0.85, `${kind.name} torso snapped vertical`)
				})
			}
		}

		// A dead enemy pushed into water never triggers returnToLand upright snap.
		const wet = new Game(slope25({water: Function.constant(-0.2)}))
		wet.m.manner = 'still'
		wet.join(0, Option.some({x: 10, y: land.ground(10, 10), yaw: 0, z: 10}))
		wet.join(FRIENDS, Option.some({x: 0, y: land.ground(0, 0), yaw: Math.PI, z: 0}), {ground: 0, kind: 0, nth: 0})
		const drowned = Option.getOrThrow(wet.m.fighter(FRIENDS))
		const input = new ActorInput()
		stepAll(wet, ticks(0.2), input)
		drowned.hp = 0
		drowned.suffer({as: Option.none(), dir: new Vec(0, 0, -1), height: 0.5, power: 5, side: 1, up: 0, wear: 20})
		forRange(0, ticks(2), () => {
			wet.step([input])
			assert.strictEqual(drowned.act.name, 'die')
		})
	})
})
