import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {executableName} from './labels.ts'

it('uses only the executable basename and keeps known aliases', () => {
	assert.strictEqual(executableName(Option.some('/tools/vite-plus (deleted)')), 'vp')
	assert.strictEqual(executableName(Option.some('/usr/bin/node')), 'node')
	assert.strictEqual(executableName(Option.none()), 'Process')
})

it('recognizes versioned Claude binaries without publishing directories or opaque filenames', () => {
	assert.strictEqual(executableName(Option.some('/home/example/.local/share/claude/versions/2.1.3')), 'claude')
	assert.strictEqual(executableName(Option.some('/tmp/0a1bcdef123456789')), 'Process')
	assert.strictEqual(executableName(Option.some('/tmp/node --token=example')), 'Process')
})
