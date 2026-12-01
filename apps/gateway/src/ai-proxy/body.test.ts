import {assert, it} from '@effect/vitest'

import {Option, Schema} from 'effect'

import {IncomingJson, openAiEndpoint, withStreamUsage} from './body.ts'

it('asks for streaming Chat Completions usage independently of the query string', () => {
	const fields = {model: 'gpt-4.1', stream: true}
	const expected = {...fields, stream_options: {include_usage: true}}
	assert.deepStrictEqual(withStreamUsage(fields, openAiEndpoint('openai/v1/chat/completions')), expected)
	assert.deepStrictEqual(withStreamUsage(fields, openAiEndpoint('openai/v1/chat/completions?x=%3F&y=1')), expected)
	assert.strictEqual(withStreamUsage(fields, openAiEndpoint('openai/v1/responses?x=1')), fields)
})

it('leaves nonstreaming calls and explicit stream options alone', () => {
	const endpoint = openAiEndpoint('openai/v1/chat/completions?x=1')
	const nonstreaming = {stream: false}
	const explicit = {stream: true, stream_options: {include_usage: false}}
	assert.strictEqual(withStreamUsage(nonstreaming, endpoint), nonstreaming)
	assert.strictEqual(withStreamUsage(explicit, endpoint), explicit)
})

it('reads open provider options exactly as they will be forwarded', () => {
	assert.deepStrictEqual(
		Schema.decodeOption(IncomingJson)('{"input":[{"custom":null,"weight":1e400}],"model":"gpt-4.1"}'),
		Schema.decodeOption(IncomingJson)('{"input":[{"custom":null,"weight":null}],"model":"gpt-4.1"}')
	)
	assert.deepStrictEqual(Schema.decodeOption(IncomingJson)('[{"model":"gpt-4.1"}]'), Option.none())
})
