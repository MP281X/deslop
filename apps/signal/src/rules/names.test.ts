import {assert, describe, it} from '@effect/vitest'

import {Array, HashSet, Number, Option} from 'effect'

import {
	NAME_MAX,
	NAME_MIN,
	WORLD_PAIR_COUNT,
	cleanName,
	isCleanName,
	isWorldName,
	nameKey,
	pickName,
	scrubTypedName,
	worldNameAt
} from './names.ts'
import {FRIENDS} from './wire.ts'

describe('player names', () => {
	it('generates 400 clean two-word world names within 2 to 12 characters', () => {
		const pairs = Array.map(Array.range(0, Number.decrement(WORLD_PAIR_COUNT)), worldNameAt)
		for (const name of pairs) {
			assert.isTrue(isWorldName(name))
			assert.isTrue(isCleanName(name))
			assert.isAtLeast(name.length, NAME_MIN)
			assert.isAtMost(name.length, NAME_MAX)
		}
		assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(pairs, nameKey))), WORLD_PAIR_COUNT)
	})

	it('cleans user-typed names to 2-12 ASCII letters or digits and rejects profanity', () => {
		assert.deepStrictEqual(cleanName('  alex9  '), Option.some('ALEX9'))
		assert.deepStrictEqual(cleanName('a-l_e.x! 12'), Option.some('ALEX12'))
		assert.deepStrictEqual(cleanName('ABCDEFGHIJKLMNO'), Option.some('ABCDEFGHIJKL'))
		assert.isTrue(Option.isNone(cleanName('A')))
		assert.isTrue(Option.isNone(cleanName('   ')))
		assert.isTrue(Option.isNone(cleanName('fuck123')))
		assert.isTrue(Option.isNone(cleanName('sh1t')))
		assert.isTrue(Option.isNone(cleanName('ass')))
		for (const bad of [
			'ASSHOLE',
			'DUMBASS',
			'CUMSHOT',
			'FUKYOU',
			'PISSOFF',
			'NIGA',
			'NI66ER',
			'FVCK',
			'KKK1',
			'SEX1'
		]) {
			assert.isTrue(Option.isNone(cleanName(bad)), bad)
		}
		// Harmless words containing short substrings remain allowed.
		for (const good of [
			'CASS',
			'GRAPE',
			'SPICE',
			'PEACOCK',
			'JANUS',
			'PARSE',
			'RACCOON',
			'DICKENS',
			'PAKISTAN',
			'DRAPE',
			'HANCOCK',
			'SCRAPER'
		]) {
			assert.deepStrictEqual(cleanName(good), Option.some(good), good)
		}
		assert.deepStrictEqual(cleanName('ASH REED'), Option.some('ASH REED'))
		assert.strictEqual(scrubTypedName('ab-9! cd_123456789'), 'AB9CD1234567')
	})

	it('keeps names unique across 32 active players and deduplicates colliding custom names', () => {
		const [, active] = Array.mapAccum(
			Array.range(0, Number.decrement(FRIENDS)),
			HashSet.empty<string>(),
			(acc, slot) => {
				const chosen = pickName('', Array.fromIterable(acc), slot * 7)
				assert.isTrue(isWorldName(chosen))
				assert.isFalse(HashSet.has(acc, nameKey(chosen)))
				return [HashSet.add(acc, nameKey(chosen)), chosen]
			}
		)
		assert.strictEqual(active.length, FRIENDS)
		// Custom name deduplication preserves the player's chosen root and stays <= 12 chars.
		assert.strictEqual(pickName('ALEX', ['ALEX'], 3), 'ALEX2')
		assert.strictEqual(pickName('ALEX', ['ALEX', 'ALEX2'], 3), 'ALEX3')
		assert.strictEqual(pickName('ABCDEFGHIJKL', ['ABCDEFGHIJKL'], 3), 'ABCDEFGHIJK2')
		// Colliding generated world name gets a fresh free world name instead of a number suffix.
		const replacement = pickName('ASH ARCH', ['ASH ARCH'], 0)
		assert.isTrue(isWorldName(replacement))
		assert.notStrictEqual(replacement, 'ASH ARCH')
		// Profanity falls back to a clean generated world name.
		const cleaned = pickName('f4gg0t', [], 11)
		assert.isTrue(isWorldName(cleaned))
	})
})
