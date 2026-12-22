import {assert, describe, it} from '@effect/vitest'

import {Option} from 'effect'

import {returnTarget, signInTarget} from './shared.ts'

describe('browser return URLs', () => {
	it.each([
		['https://mp281x.xyz/path', 'https://mp281x.xyz/path'],
		['https://gateway.mp281x.xyz/path?x=1', 'https://gateway.mp281x.xyz/path?x=1'],
		['https://nested.gateway.mp281x.xyz/', 'https://nested.gateway.mp281x.xyz/'],
		['https://gateway.mp281x.xyz/?q=a\nb', 'https://gateway.mp281x.xyz/?q=ab'],
		['http://gateway.mp281x.xyz/', undefined],
		['https://mp281x.xyz.attacker.example/', undefined],
		['https://notmp281x.xyz/', undefined],
		['https://person@gateway.mp281x.xyz/', undefined],
		['/relative', undefined]
	])('%s', (next, target) => {
		assert.strictEqual(Option.getOrUndefined(returnTarget(next, 'https://gateway.mp281x.xyz', 'public')), target)
	})

	it('limits local sign-in to the same origin', () => {
		assert.isTrue(Option.isSome(returnTarget('http://localhost:5101/path', 'http://localhost:5101', 'local')))
		assert.isTrue(Option.isNone(returnTarget('http://localhost:5102/path', 'http://localhost:5101', 'local')))
	})

	it('sends a retry on Gateway’s own page to the app that first asked, and drops the last attempt’s error', () => {
		const gateway = 'https://gateway.mp281x.xyz'
		function ends(page: string) {
			return Option.getOrUndefined(signInTarget(page, gateway, 'public'))
		}
		const failed = new URLSearchParams({error: 'GitHub sign-in was cancelled', next: 'https://stash.mp281x.xyz/notes'})
		assert.strictEqual(ends(`${gateway}/?${failed}`), 'https://stash.mp281x.xyz/notes')
		assert.strictEqual(ends(`${gateway}/?error=refused&range=7d`), `${gateway}/?range=7d`)
		assert.isUndefined(ends(`${gateway}/?next=${encodeURIComponent('https://attacker.example/')}`))
		// Another app's own parameters are its own.
		assert.strictEqual(ends('https://stash.mp281x.xyz/?next=a&error=b'), 'https://stash.mp281x.xyz/?next=a&error=b')
	})
})
