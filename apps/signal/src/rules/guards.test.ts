import {assert, describe, it} from '@effect/vitest'

import {Array, Function, MutableRef, Number, Option, Predicate, pipe} from 'effect'

import {Commands} from './commands.ts'
import {Country} from './country.ts'
import {exactHypot} from './exact.ts'
import {AID, Game} from './game.ts'
import {Journal, Replica} from './journal.ts'
import {BODY_RADIUS} from './land.ts'
import type {Land} from './land.ts'
import {forRange} from './math.ts'
import {SETTLEMENTS} from './settlements.ts'
import {Sight} from './sight.ts'
import {Way} from './solid.ts'
import {FIELD, fieldKey} from './survey.ts'
import type {Site} from './watershed.ts'
import {ACTORS, ActorInput, ENEMIES, FRIENDS, RINGS, Word, gestureOfLock, isGesture, makeInputs} from './wire.ts'

import {createTestLand} from '#test/land.ts'

const ENEMY_SLOTS = Array.range(FRIENDS, Number.decrement(ACTORS))
const CELLS = Array.flatMap(Array.range(-10, 10), i => Array.map(Array.range(-10, 10), j => ({i, j})))

function activeFoes(game: Game) {
	return Array.filter(ENEMY_SLOTS, slot => game.m.on[slot] === 1)
}

// How many of them keep that court.
function keeping(game: Game, site: Site) {
	return Array.countBy(activeFoes(game), slot => game.m.grounds[slot] === site.key)
}

function approachFor(land: Land, site: Site) {
	const z = site.z - 13
	return {x: site.x, y: land.floor(site.x, z, site.y + 4), yaw: 0, z}
}

function findSitesByKind(country: Country, kinds: readonly Site['kind'][]) {
	const found: Partial<Record<Site['kind'], Site>> = {}
	forRange(-10, 11, i => {
		forRange(-10, 11, j => {
			const site = country.map.district(i, j)
			if (Predicate.isUndefined(site)) return
			if (Array.contains(kinds, site.kind) && Predicate.isUndefined(found[site.kind])) found[site.kind] = site
		})
	})
	return Array.map(kinds, kind => Option.getOrThrow(Option.fromUndefinedOr(found[kind])))
}

function assertClearOfBuildingsAndOverlap(
	land: Land,
	game: Game,
	slots: readonly number[],
	options: {readonly minGap: number}
) {
	const way = new Way()
	for (const slot of slots) {
		const foe = game.v[slot]
		assert.isDefined(foe)
		for (const solid of land.near(foe.x, foe.z, 2)) {
			if (solid.y1 > foe.y && solid.y0 <= foe.y + 2.05) {
				assert.isAtLeast(solid.away(foe.x, foe.z, way).d, BODY_RADIUS)
			}
		}
		for (const otherSlot of Array.filter(slots, other => other > slot)) {
			const other = game.v[otherSlot]
			assert.isDefined(other)
			assert.isAtLeast(exactHypot(foe.x - other.x, foe.z - other.z), options.minGap)
		}
	}
}

describe('major district garrisons and wire capacity', () => {
	it('keeps capacity for overlapping garrisons and round-trips wire locks and hooks across every enemy slot', () => {
		assert.isAtLeast(ENEMIES, 20)
		assert.strictEqual(ACTORS, FRIENDS + ENEMIES)
		assert.isBelow(ACTORS, RINGS)

		const sent = new ActorInput()
		const got = new ActorInput()
		const phone = new Commands()
		const host = new Commands()
		for (const slot of ENEMY_SLOTS) {
			sent.clear()
			sent.lock = slot
			const tick = Number.increment(slot - FRIENDS)
			phone.put(tick, {gesture: sent.gesture, stick: 0})
			assert.isTrue(Option.getOrThrow(host.hear(phone.packet(tick), tick, 0)))
			assert.isTrue(host.get(tick, got))
			assert.strictEqual(got.lock, slot)
			sent.word = Word.Cut
			sent.way = 0.75
			sent.held = 120
			assert.isTrue(isGesture(sent.gesture))
			got.ask(sent.gesture)
			assert.strictEqual(got.lock, slot)
			assert.strictEqual(got.word, Word.Cut)

			sent.clear()
			sent.lock = slot
			sent.word = Word.Hook
			sent.who = slot
			assert.isTrue(isGesture(sent.gesture))
			got.ask(sent.gesture)
			assert.strictEqual(got.lock, slot)
			assert.strictEqual(got.who, slot)
		}

		// Beyond ENEMIES lock and gap between ACTORS and RINGS are rejected.
		assert.isFalse(isGesture(gestureOfLock(Number.increment(ENEMIES))))
		sent.clear()
		sent.word = Word.Hook
		sent.who = ACTORS
		assert.isFalse(isGesture(sent.gesture))

		// Journal + Replica replay lock changes on the highest enemy slot.
		const land = createTestLand()
		const game = new Game(land)
		game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
		const lastSlot = Number.decrement(ACTORS)
		game.join(lastSlot, Option.some({x: 0, y: 0, yaw: Math.PI, z: 6}))
		const page = new Float64Array(game.size)
		game.save(page)

		const copy = new Game(land)
		assert.isTrue(copy.load(page))
		const replica = new Replica(copy)
		const journal = new Journal()
		const commands = new Commands()
		const sight = new Sight()
		sight.look(game, 0)
		sight.take()
		const lockOnly = new ActorInput()
		lockOnly.lock = lastSlot
		commands.put(1, {gesture: lockOnly.gesture, stick: 0})
		journal.begin(1)
		journal.add(0, 1, commands)
		game.step([lockOnly])
		replica.apply(journal.packet(1, sight, 0))
		assert.strictEqual(replica.control[0]?.lock, lastSlot)
		assert.strictEqual(copy.m.target(0), lastSlot)
	})

	it('spawns 8 to 10 deterministic, building-free, non-overlapping wild enemies in every non-shrine major district', () => {
		for (const seed of [1655, 42_046]) {
			const country = new Country(Function.constant(1), seed)
			const land = country.land(createTestLand())
			for (const site of findSitesByKind(country, ['town', 'hamlet', 'aqueduct', 'tower'])) {
				const fight = country.fight(site.key)
				assert.isDefined(fight)
				assert.strictEqual(fight.radius, 24)
				assert.deepStrictEqual(fight.at, {x: site.x, y: site.y, yaw: 0, z: site.z + 6})

				const a = new Game(land)
				const b = new Game(land)
				const approach = approachFor(land, site)
				assert.isTrue(a.join(0, Option.some(approach)))
				assert.isTrue(b.join(0, Option.some(approach)))
				a.encounter()
				b.encounter()

				const slots = activeFoes(a)
				assert.isAtLeast(slots.length, 8)
				assert.isAtMost(slots.length, 10)
				assert.deepStrictEqual(activeFoes(b), slots)

				// Lead sentry sits on the major home (site.x, site.z + 6).
				const lead = a.v[FRIENDS]
				assert.isDefined(lead)
				assert.closeTo(lead.x, site.x, 1e-4)
				assert.closeTo(lead.z, site.z + 6, 1e-4)

				assertClearOfBuildingsAndOverlap(land, a, slots, {minGap: 1.4})
				for (const slot of slots) {
					const foe = a.v[slot]
					const twin = b.v[slot]
					assert.isDefined(foe)
					assert.isDefined(twin)
					assert.strictEqual(a.m.grounds[slot], site.key)
					assert.isBelow(a.m.kinds[slot] ?? 99, 4)
					assert.strictEqual(foe.x, twin.x)
					assert.strictEqual(foe.y, twin.y)
					assert.strictEqual(foe.z, twin.z)
					assert.strictEqual(a.m.kinds[slot], b.m.kinds[slot])
					assert.isAtMost(Math.abs(foe.x - site.x), 13)
					assert.isAtMost(Math.abs(foe.z - site.z), 13)
					assert.closeTo(foe.y, site.y, 0.08)
					assert.isAtLeast(foe.y, land.water(foe.x, foe.z))
					assert.isAtLeast(exactHypot(foe.x - approach.x, foe.z - approach.z), 2.4)
				}
			}
		}
	})

	it('musters both neighbouring districts and still keeps a distant shrine defended', () => {
		const country = new Country(Function.constant(1), 42_046)
		const land = country.land(createTestLand())
		// Two garrisons near enough for somebody between them to wake both.
		const [a, b] = pipe(
			Array.range(0, 440),
			Array.map(k => country.map.district((k % 21) - 10, Math.floor(k / 21) - 10)),
			Array.filter(Predicate.isNotUndefined),
			Array.filter(site => Option.isNone(SETTLEMENTS[site.kind].trial)),
			homes => Array.cartesian(homes, homes),
			Array.findFirst(pair => pair[1].z > pair[0].z && exactHypot(pair[0].x - pair[1].x, pair[0].z - pair[1].z) < 50),
			Option.getOrThrow
		)
		const [shrine] = findSitesByKind(country, ['shrine'])
		assert.isDefined(shrine)
		const game = new Game(land)
		assert.isTrue(game.join(0, Option.some({...b.at, z: b.z - 13})))
		assert.isTrue(game.join(1, Option.some(approachFor(land, shrine))))
		game.encounter()
		const slots = activeFoes(game)
		for (const site of [a, b]) {
			assert.isAtLeast(
				Array.countBy(slots, slot => game.m.grounds[slot] === site.key),
				8
			)
		}
		assert.strictEqual(
			Array.countBy(slots, slot => game.m.grounds[slot] === shrine.key),
			1
		)
	})

	it('keeps shrines as solo trials and non-site wild camps as single enemies', () => {
		const country = new Country(Function.constant(1))
		const land = country.land(createTestLand())
		const [shrine] = findSitesByKind(country, ['shrine'])
		assert.isDefined(shrine)

		const shrineGame = new Game(land)
		assert.isTrue(shrineGame.join(0, Option.some(approachFor(land, shrine))))
		shrineGame.encounter()
		assert.strictEqual(activeFoes(shrineGame).length, 1)
		assert.strictEqual(shrineGame.m.grounds[FRIENDS], shrine.key)

		const foundCamp = MutableRef.make(
			Option.none<{
				readonly at: {readonly x: number; readonly y: number; readonly yaw: number; readonly z: number}
				readonly key: number
			}>()
		)
		for (const cell of CELLS) {
			if (Option.isSome(foundCamp.current)) break
			const field = country.field(cell.i, cell.j)
			const fight = Option.getOrUndefined(field.fight)
			if (Option.isNone(field.site) && Predicate.isNotUndefined(fight)) {
				const nearSite = MutableRef.make(false)
				country.nearby(cell.i * FIELD + 20, cell.j * FIELD + 20, 70, () => {
					nearSite.current = true
				})
				if (!nearSite.current) foundCamp.current = Option.some({at: fight.at, key: fieldKey(cell.i, cell.j)})
			}
		}
		const camp = Option.getOrThrow(foundCamp.current)
		const campGame = new Game(land)
		const campApproach = {
			x: camp.at.x + 11,
			y: land.floor(camp.at.x + 11, camp.at.z, camp.at.y + 4),
			yaw: -Math.PI / 2,
			z: camp.at.z
		}
		assert.isTrue(campGame.join(0, Option.some(campApproach)))
		campGame.encounter()
		assert.strictEqual(
			Array.countBy(activeFoes(campGame), slot => campGame.m.grounds[slot] === camp.key),
			1
		)
	})

	it('preserves checkpoint replay, unwatched/Dev replacement, and respawn behaviour with 8-10 district guards', () => {
		const country = new Country(Function.constant(1))
		const land = country.land(createTestLand())
		const [town] = findSitesByKind(country, ['town'])
		assert.isDefined(town)

		// 1) Reclaims unwatched distant enemies so a district gets its full garrison, while never evicting a DEV foe.
		const game = new Game(land)
		const approach = approachFor(land, town)
		assert.isTrue(game.join(0, Option.some(approach)))
		forRange(0, 4, i => {
			game.join(FRIENDS + i, Option.some({x: town.x + 300 + i * 10, y: 0, yaw: 0, z: town.z + 300}), {
				ground: 0,
				kind: 0,
				nth: 0
			})
		})
		game.encounter()
		const districtCount = Array.countBy(activeFoes(game), slot => game.m.grounds[slot] === town.key)
		assert.isAtLeast(districtCount, 8)
		assert.isAtMost(districtCount, 10)

		// 2) Bit-identical save/load replay with all 8-10 guards active.
		const asked = makeInputs()
		forRange(0, 60, () => {
			game.step(asked)
		})
		const page = new Float64Array(game.size)
		game.save(page)
		const replay = new Game(land)
		assert.isTrue(replay.load(page))
		forRange(0, 120, () => {
			game.step(asked)
			replay.step(asked)
		})
		const copy = new Float64Array(replay.size)
		game.save(page)
		replay.save(copy)
		assert.deepStrictEqual(page, copy)

		// 3) Dev spawnAhead replaces only the farthest guard if full and is kept across subsequent encounter() calls.
		game.spawnAhead(0, 'first')
		assert.strictEqual(
			Array.countBy(activeFoes(game), slot => game.m.grounds[slot] === -1),
			1
		)
		forRange(0, 24, () => {
			game.step(asked)
			game.encounter()
		})
		assert.strictEqual(
			Array.countBy(activeFoes(game), slot => game.m.grounds[slot] === -1),
			1
		)

		// 4) Respawn: defeating one guard does not respawn it mid-fight; leaving >55m clears all and returning respawns cleanly.
		const respawn = new Game(land)
		assert.isTrue(respawn.join(0, Option.some(approach)))
		respawn.encounter()
		const expectedCount: number = keeping(respawn, town)
		assert.isAtLeast(expectedCount, 8)
		const first = Option.getOrThrow(respawn.m.fighter(FRIENDS))
		first.hp = 0
		first.dead = true
		forRange(0, 36, () => {
			respawn.step(asked)
			respawn.encounter()
		})
		assert.strictEqual(keeping(respawn, town), expectedCount)

		// Move hero >55m away so the garrison despawns cleanly.
		const hero = Option.getOrThrow(respawn.m.fighter(0))
		hero.place.put(town.x, land.floor(town.x, town.z - 80, town.y + 10), town.z - 80)
		respawn.read()
		forRange(0, 24, () => {
			respawn.step(asked)
			respawn.encounter()
		})
		assert.strictEqual(keeping(respawn, town), 0)

		// Returning respawns the exact same garrison count.
		hero.place.put(approach.x, approach.y, approach.z)
		respawn.read()
		forRange(0, 24, () => {
			respawn.step(asked)
			respawn.encounter()
		})
		assert.strictEqual(keeping(respawn, town), expectedCount)

		// 5) Party wipe raises nearby district guards onto open non-overlapping court spots without clipping buildings.
		const wipe = new Game(land)
		assert.isTrue(wipe.join(0, Option.some(approach)))
		wipe.encounter()
		const wipeHero = Option.getOrThrow(wipe.m.fighter(0))
		wipeHero.place.put(town.x, town.y, town.z + 4)
		wipeHero.hp = 0
		wipeHero.dead = true
		forRange(0, AID.wipe, () => {
			wipe.step(asked)
		})
		assert.isAtMost(exactHypot(wipeHero.place.x - town.x, wipeHero.place.z - town.z), 72)
		const raised = activeFoes(wipe)
		for (const slot of raised) assert.isFalse(wipe.v[slot]?.dead)
		assertClearOfBuildingsAndOverlap(land, wipe, raised, {minGap: 1.05})
	})
})
