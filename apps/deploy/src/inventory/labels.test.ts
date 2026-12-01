import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {executableLabel} from './labels.ts'

it('uses only the executable basename and keeps known aliases', () => {
	assert.deepStrictEqual(executableLabel(Option.some('/tools/vite-plus (deleted)')), {detail: '', name: 'vp'})
	assert.deepStrictEqual(executableLabel(Option.some('/usr/bin/node')), {detail: '', name: 'node'})
	assert.deepStrictEqual(executableLabel(Option.none()), {detail: '', name: 'Process'})
})
