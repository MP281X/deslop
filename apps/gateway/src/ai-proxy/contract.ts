import {Array, Function, HashMap, Option, Schema, String, Struct, Tuple} from 'effect'

import {Model} from 'effect/schema'

import {TileId} from '@deslop/components/wall'
import {User} from '@deslop/runtime/shared/auth'

// What every provider answers to a key it no longer takes. A 403 is about what was asked, such as a model the key may not use.
export const REFUSED = 401

export type AiProvider = typeof AiProvider.Type
export const AiProvider = Schema.Literals(['anthropic', 'openai', 'opencode'])
export type AiKeySecret = typeof AiKeySecret.Type
export const AiKeySecret = Schema.String.check(
	Schema.isPattern(/^(?:oc_sk_|sk-)[A-Za-z0-9_-]+$/u, {
		message: 'Enter an OpenCode (oc_sk_), Anthropic (sk-ant-), or OpenAI (sk-) key.'
	})
)

// One saved key, which the calls made with it name; a replaced key gets a new one.
export type AiKeyId = typeof AiKeyId.Type
export const AiKeyId = Schema.NonEmptyString.pipe(Schema.brand('AiKeyId'))

// Each fixed provider's name and required secret prefix.
export const PROVIDERS = {
	anthropic: {name: 'Anthropic', prefix: 'sk-ant-'},
	openai: {name: 'OpenAI', prefix: 'sk-'},
	opencode: {name: 'OpenCode', prefix: 'oc_sk_'}
} as const satisfies Record<AiProvider, {readonly name: string; readonly prefix: string}>

// A key's tile on the wall; an app's name holds no underscore, so none is ever called this.
export function keyTile(provider: AiProvider) {
	return TileId.make(`key_${provider}`)
}

export function keyProvider(secret: AiKeySecret): AiProvider {
	if (String.startsWith(secret, 'oc_sk_')) return 'opencode'
	if (String.startsWith(secret, 'sk-ant-')) return 'anthropic'
	return 'openai'
}

// A key as its tile shows it, masked.
export class AiKeyEntry extends Schema.Class<AiKeyEntry, {readonly brand: unique symbol}>('gateway/AiKeyEntry')({
	id: AiKeyId,
	last4: Schema.String,
	lastStatus: Schema.OptionFromNullOr(Schema.Int),
	provider: AiProvider,
	// How many calls in a row its provider refused, and since when; an accepted one starts over.
	refusedCalls: Schema.Int,
	refusedSince: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)
}) {}

// What a saved key's last answers say of it: nothing yet, or whether its provider took it.
export type KeyState = typeof KeyState.Type
export const KeyState = Schema.Literals(['Not set', 'Untested', 'Accepted', 'Refused'])

// Each provider with its key, saved or not.
export function providerKeys(keys: readonly AiKeyEntry[]) {
	const saved = HashMap.fromIterable(Array.map(keys, key => Tuple.make(key.provider, key)))
	return Array.map(AiProvider.literals, provider => {
		const key = HashMap.get(saved, provider)
		const state = Option.match(key, {
			onNone: Function.constant<KeyState>('Not set'),
			onSome: entry =>
				Option.match(entry.lastStatus, {
					onNone: Function.constant<KeyState>('Untested'),
					onSome: status => (status === REFUSED ? 'Refused' : 'Accepted')
				})
		})
		return {key, name: PROVIDERS[provider].name, provider, state}
	})
}

// The status to keep from a provider's answer, when it says anything about the key: refused, whatever was asked, or accepted for a call. A rate limit, a provider error or a catalogue read that works, which OpenCode answers to anyone, leaves the last one standing.
export function keyVerdict(method: string, status: number) {
	return Option.liftPredicate(status, found => found === REFUSED || (method === 'POST' && found >= 200 && found < 300))
}

// A key as an agent sees it: whether it is saved and what its last call said of it, never any of its characters.
export class AiKeyState extends Schema.Class<AiKeyState, {readonly brand: unique symbol}>('gateway/AiKeyState')({
	name: Schema.String,
	provider: AiProvider,
	state: KeyState
}) {}

// A provider credential; the secret never returns to the page.
export class AiKey extends Model.Class<AiKey>('AiKey')({
	keyId: AiKeyId,
	last4: Schema.String,
	lastStatus: Model.FieldOption(Schema.Int),
	owner: Model.Sensitive(User.fields.id),
	provider: AiProvider,
	refusedCalls: Schema.Int,
	refusedSince: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	secret: Model.Sensitive(Schema.RedactedFromValue(AiKeySecret))
}) {
	static readonly table = 'ai_keys'
}

export class AiKeyIdentity extends Schema.Class<AiKeyIdentity, {readonly brand: unique symbol}>(
	'gateway/AiKeyIdentity'
)(Struct.pick(AiKey.fields, ['keyId', 'owner', 'provider'])) {}

// A request Gateway answers itself, without reaching the provider.
export class AiRefusalError extends Schema.TaggedError<AiRefusalError, {readonly brand: unique symbol}>()(
	'AiRefusalError',
	{message: Schema.String, status: Schema.Int}
) {}

export type JsonBody = typeof JsonBody.Type
// An inference request's body, as both the model policy and the provider read it.
export const JsonBody = Schema.JsonObject
