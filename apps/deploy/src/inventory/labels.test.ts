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

it('recognizes versioned Claude binaries without publishing directories or opaque filenames', () => {
	assert.strictEqual(executableLabel(Option.some('/home/example/.local/share/claude/versions/2.1.3')).name, 'claude')
	assert.strictEqual(executableLabel(Option.some('/tmp/0a1bcdef123456789')).name, 'Process')
	assert.strictEqual(executableLabel(Option.some('/tmp/node --token=example')).name, 'Process')
})
