import {assert, it} from '@effect/vitest'

import {appTitle} from './components.ts'

it('names an app without a title by its words', () => {
	assert.strictEqual(appTitle('opm'), 'OPM')
	assert.strictEqual(appTitle('my-new-app'), 'My New App')
})
