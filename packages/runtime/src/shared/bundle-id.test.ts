import {assert, it} from '@effect/vitest'

import {bundleIds} from './bundle-id.ts'

// Apple's bundle id segments start with a letter, so a kebab-case name keeps the `.x` the app generator has always written.
it('writes each bundle id of a kebab-case app with segments that start with a letter', () => {
	assert.deepStrictEqual(bundleIds('trips'), {
		dev: 'xyz.mp281x.trips.dev',
		devDev: 'xyz.mp281x.trips.dev.dev',
		release: 'xyz.mp281x.trips'
	})
	assert.strictEqual(bundleIds('my-2nd-app').release, 'xyz.mp281x.my.x2nd.xapp')
})
