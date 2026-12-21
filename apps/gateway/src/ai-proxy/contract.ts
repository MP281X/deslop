import {Array, HashMap, Option, Schema, String, Struct, Tuple, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError, RpcMember, User} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

const REFUSED_STATUSES = [401, 403]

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

export function keyProvider(secret: AiKeySecret): AiProvider {
	if (String.startsWith(secret, 'oc_sk_')) return 'opencode'
	if (String.startsWith(secret, 'sk-ant-')) return 'anthropic'
	return 'openai'
}

export class AiSetKey extends Schema.Class<AiSetKey, {readonly brand: unique symbol}>('gateway/AiSetKey')({
	secret: Schema.RedactedFromValue(AiKeySecret)
}) {}

// A key as the keys page lists it, with when it was saved, so the open Duo's second pane opens the newest.
export class AiKeyEntry extends Schema.Class<AiKeyEntry, {readonly brand: unique symbol}>('gateway/AiKeyEntry')({
	addedAt: DateTimeUtcFromFiniteMillis,
	last4: Schema.String,
	lastStatus: Schema.OptionFromNullOr(Schema.Int),
	provider: AiProvider
}) {}

// The status to keep from a provider's answer, when it says anything about the key: refused, or accepted for a call. A rate limit, a provider error or OpenCode's catalogue, which answers anyone, leaves the last one standing.
export function keyVerdict(method: string, status: number) {
	return Option.liftPredicate(
		status,
		found => Array.contains(REFUSED_STATUSES, found) || (method === 'POST' && found >= 200 && found < 300)
	)
}

// Why a saved key no longer works, from the last answer that said so.
export function keyProblem(entry: AiKeyEntry) {
	return pipe(
		entry.lastStatus,
		Option.filter(status => Array.contains(REFUSED_STATUSES, status)),
		Option.map(status => `Refused (${status})`)
	)
}

export type FixedKeyRow = {
	readonly added: Option.Option<AiKeyEntry['addedAt']>
	readonly masked: string
	readonly name: string
	readonly problem: Option.Option<string>
	readonly provider: AiProvider
	readonly saved: boolean
}

// Always lists all three fixed providers, masked when present.
export function fixedKeyRows(keys: readonly AiKeyEntry[]): readonly FixedKeyRow[] {
	const byProvider = HashMap.fromIterable(Array.map(keys, entry => Tuple.make(entry.provider, entry)))
	return Array.map(AiProvider.literals, provider =>
		pipe(
			byProvider,
			HashMap.get(provider),
			Option.match({
				onNone: () =>
					({
						added: Option.none(),
						masked: 'Not set',
						name: PROVIDERS[provider].name,
						problem: Option.none(),
						provider,
						saved: false
					}) satisfies FixedKeyRow,
				onSome: entry =>
					({
						added: Option.some(entry.addedAt),
						masked: String.isEmpty(entry.last4) ? '••••' : `•••• ${entry.last4}`,
						name: PROVIDERS[provider].name,
						problem: keyProblem(entry),
						provider,
						saved: true
					}) satisfies FixedKeyRow
			})
		)
	)
}

// A key as an agent sees it: whether it is saved and was last accepted, never any of its characters.
export class AiKeyState extends Schema.Class<AiKeyState, {readonly brand: unique symbol}>('gateway/AiKeyState')({
	name: Schema.String,
	problem: Schema.OptionFromOptionalKey(Schema.String),
	provider: AiProvider,
	saved: Schema.Boolean
}) {}

export const AiProxyRpcs = RpcGroup.make(
	Rpc.make('ai-proxy.key', {error: AuthError, stream: true, success: Schema.Array(AiKeyEntry)}),
	Rpc.make('ai-proxy.removeKey', {error: AuthError, payload: {provider: AiProvider}}),
	Rpc.make('ai-proxy.setKey', {error: AuthError, payload: AiSetKey})
).middleware(RpcMember)

// One person's provider credential; the secret never returns to the page.
export class AiKey extends Model.Class<AiKey>('AiKey')({
	addedAt: Model.DateTimeInsertFromNumber,
	keyId: AiKeyId,
	last4: Schema.String,
	lastStatus: Model.FieldOption(Schema.Int),
	owner: Model.Sensitive(User.fields.id),
	provider: AiProvider,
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
