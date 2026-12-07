import {assert, it} from '@effect/vitest'

import {Array, Option, String} from 'effect'

import {viteSource} from './web-files.ts'

// A written config that held a heap size or a tool list would go stale when the manifest or `appBuild` changed; it hands over the manifest whole instead.
it('writes a config that holds nothing appBuild reads from the manifest', () => {
	const sources = [viteSource(Option.none()), viteSource(Option.some('profile'))]
	assert.deepStrictEqual(
		Array.map(sources, String.includes("import manifest from './package.json' with {type: 'json'}")),
		[true, true]
	)
	assert.deepStrictEqual(
		Array.map(sources, source => Option.isSome(String.match(source, /\d|\[/u))),
		[false, false]
	)
})
