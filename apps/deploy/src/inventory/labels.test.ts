import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {ProcessLabel} from './contract.ts'
import {executableLabel} from './labels.ts'

it('uses only the executable basename and keeps known aliases', () => {
	assert.deepStrictEqual(
		executableLabel(Option.some('/tools/vite-plus (deleted)')),
		ProcessLabel.make({detail: '', name: 'vp'})
	)
	assert.deepStrictEqual(executableLabel(Option.some('/usr/bin/node')), ProcessLabel.make({detail: '', name: 'node'}))
	assert.deepStrictEqual(executableLabel(Option.none()), ProcessLabel.make({detail: '', name: 'Process'}))
})
