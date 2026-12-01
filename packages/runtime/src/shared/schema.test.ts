import {assert, it} from '@effect/vitest'

import {Option, Schema} from 'effect'

import {HttpUrl, Port, RuntimeConfig} from './schema.ts'

const CONFIG = {name: 'test', version: '0.1.0'}

it('keeps URL and decimal port strings as supplied', () => {
	const url = 'HTTPS://Example.test:443/a?b=c'
	assert.strictEqual(Schema.encodeSync(HttpUrl)(Schema.decodeSync(HttpUrl)(url)), url)
	assert.strictEqual(Schema.encodeSync(Port)(Schema.decodeSync(Port)('00001')), '00001')
})

it.each(['0', '65536', '+80', '80.0'])('rejects %s as a port', value => {
	assert.isTrue(Option.isNone(Schema.decodeOption(Port)(value)))
})

it('round-trips the supplied origin and leaves absent origins off the wire', () => {
	const encoded = {...CONFIG, auth: 'HTTPS://Example.test:443/'}
	const decoded = Schema.decodeSync(RuntimeConfig)(encoded)
	assert.deepStrictEqual(decoded, {...CONFIG, auth: Option.some(encoded.auth), traces: Option.none()})
	assert.deepStrictEqual(Schema.encodeSync(RuntimeConfig)(decoded), encoded)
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
