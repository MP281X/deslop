import {assert, it} from '@effect/vitest'

import {Option, Schema, String} from 'effect'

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
])('rejects %s as an app origin', gateway => {
	assert.isTrue(Option.isNone(Schema.decodeOption(RuntimeConfig)({...CONFIG, gateway})))
})

it.each(['Bad_App', '-name', 'app-', 'a.b', String.repeat('a', 64)])('rejects invalid service label %s', name => {
	assert.isFalse(Schema.is(RuntimeConfig.fields.name)(name))
})

it.each(['0.2.0', '1.0.0', '1.12.3'])('accepts stable release %s', version => {
	assert.isTrue(Schema.is(RuntimeConfig.fields.version)(version))
})
