import {Array, Boolean, Effect, Function, Option, Schema, String, pipe} from 'effect'

import type {HttpServerRequest} from 'effect/http'

import {AiModelId} from '@deslop/runtime/shared/ai'

import {IncomingJson, openAiEndpoint, withStreamUsage} from './body.ts'
import {AiRefusalError} from './contract.ts'

function isClaude(value: string) {
	return pipe(value, String.match(/(?:^|\/)claude-/iu), Option.isSome)
}
export const prepareInference = Effect.fn('Inference.prepareInference')(function* (
	request: HttpServerRequest.HttpServerRequest,
	rest: string
) {
	const method = yield* Schema.decodeUnknownEffect(
		Schema.Literals(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
	)(request.method)
	const endpoint = openAiEndpoint(rest)
	const sent = yield* Boolean.match(method === 'GET' || method === 'HEAD', {
		onFalse: Effect.fnUntraced(function* () {
			if (
				!Option.exists(Option.fromUndefinedOr(request.headers['content-type']), type =>
					String.startsWith(String.toLowerCase(type), 'application/json')
				) ||
				!Option.match(Option.fromUndefinedOr(request.headers['content-encoding']), {
					onNone: Function.constTrue,
					onSome: encoding => String.toLowerCase(encoding) === 'identity'
				})
			) {
				return yield* AiRefusalError.make({message: 'Send the body as uncompressed JSON', status: 415})
			}
			const bytes = new Uint8Array(yield* request.arrayBuffer)
			// The model policy and the provider read the same parsed JSON: the body is sent as Gateway decoded it.
			const parsed = yield* pipe(
				Option.liftThrowable(() => new TextDecoder('utf-8', {fatal: true}).decode(bytes))(),
				Option.flatMap(Schema.decodeOption(IncomingJson)),
				Option.map(fields => ({
					fields: withStreamUsage(fields, endpoint),
					model: Schema.decodeUnknownOption(AiModelId)(fields['model'])
				})),
				Option.match({
					onNone: () => AiRefusalError.make({message: 'The body must be a JSON object', status: 400}),
					onSome: Effect.succeed
				})
			)
			return {body: Option.some(parsed.fields), model: parsed.model}
		}),
		onTrue: () => Effect.succeed({body: Option.none<IncomingJson>(), model: Option.none<AiModelId>()})
	})
	const decoded: {path: Option.Option<string>} = {path: Option.some(Array.headNonEmpty(String.split(rest, '?')))}
	while (Option.exists(decoded.path, String.includes('%'))) {
		decoded.path = Option.flatMap(decoded.path, Option.liftThrowable(decodeURIComponent))
	}
	if (Option.isNone(decoded.path) || Option.exists(decoded.path, String.includes('..'))) {
		return yield* AiRefusalError.make({message: 'Invalid inference path', status: 400})
	}
	if (String.startsWith(rest, 'openai/')) {
		if (method !== 'POST' || Option.isNone(endpoint)) {
			return yield* AiRefusalError.make({message: 'Unknown OpenAI endpoint', status: 404})
		}
		return {
			body: sent.body,
			method,
			model: sent.model,
			url: `https://api.openai.com/${String.slice(rest, 'openai/'.length)}`
		}
	}
	if (!String.startsWith(rest, 'anthropic/')) {
		if (Option.exists(sent.model, isClaude) || Option.exists(decoded.path, isClaude)) {
			return yield* AiRefusalError.make({
				message: 'Claude must use the Anthropic key: use /ai/anthropic/v1/messages',
				status: 403
			})
		}
		return {body: sent.body, method, model: sent.model, url: `https://opencode.ai/inference/${rest}`}
	}
	if (method !== 'POST' || pipe(rest, String.match(/^anthropic\/v1\/messages(?:\?.*)?$/u), Option.isNone)) {
		return yield* AiRefusalError.make({message: 'Unknown Anthropic endpoint', status: 404})
	}
	return {
		body: sent.body,
		method,
		model: sent.model,
		url: `https://api.anthropic.com/${String.slice(rest, 'anthropic/'.length)}`
	}
})
