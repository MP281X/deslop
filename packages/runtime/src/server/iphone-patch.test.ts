import {assert, it} from '@effect/vitest'

import {Array, pipe} from 'effect'

import {differences} from './iphone-patch.ts'

// As Expo's updater puts a version together.
function patched(old: Uint8Array, patch: ReturnType<typeof differences>) {
	const now = {from: 0, to: 0}
	return pipe(
		Array.chunksOf(patch.steps, 3),
		Array.flatMap(step => {
			const start = {...now}
			now.from += step[0] + (step[2] ?? 0)
			now.to += step[0]
			return Array.fromIterable(
				patch.changed.subarray(start.to, now.to).map((byte, at) => byte + (old[start.from + at] ?? 0))
			)
		}),
		Uint8Array.from.bind(Uint8Array)
	)
}

it('tells a new version as pieces of the old one, which put together are the new version again', () => {
	const old = Uint8Array.from(Array.makeBy(5000, at => (at * at) % 251))
	const versions = {
		changed: old.map((byte, at) => (at % 700 === 0 ? byte + 9 : byte)),
		empty: new Uint8Array(),
		longer: new Uint8Array([
			...old.subarray(0, 1000),
			...Array.makeBy(90, at => at * 3),
			...old.subarray(1000),
			1,
			2,
			3
		]),
		moved: new Uint8Array([...old.subarray(3000), ...old.subarray(0, 3000)]),
		other: Uint8Array.from(Array.makeBy(300, at => (at * 7) % 13)),
		same: old,
		shorter: old.subarray(40, 200)
	}
	for (const next of [
		versions.changed,
		versions.empty,
		versions.longer,
		versions.moved,
		versions.other,
		old,
		versions.shorter
	]) {
		assert.deepStrictEqual(patched(old, differences(old, next)), Uint8Array.from(next))
		assert.deepStrictEqual(patched(new Uint8Array(), differences(new Uint8Array(), next)), Uint8Array.from(next))
	}
	assert.strictEqual(differences(old, versions.changed).steps.length, 3)
	assert.strictEqual(differences(old, versions.moved).steps.length, 9)
})
