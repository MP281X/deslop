import {assert, it} from '@effect/vitest'

import {Option, Schema} from 'effect'

import {Port, RuntimeConfig} from './schema.ts'

const CONFIG = {name: 'test', version: '0.1.0'}

it.each(['0', '65536', '+80', '80.0'])('rejects %s as a port', value => {
	assert.isTrue(Option.isNone(Schema.decodeOption(Port)(value)))
})

it.each([
	'ftp://example.test/',
	'https://user:pw@example.test/',
	'https://example.test/#fragment',
	'https://example.test/path',
	'https://example.test/?query'
])('rejects %s as an app origin', auth => {
	assert.isTrue(Option.isNone(Schema.decodeOption(RuntimeConfig)({...CONFIG, auth})))
})
