import {Array, Function, HashMap, Option, Schema, String, Struct, Tuple} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError, RpcMember, User} from '@deslop/runtime/shared/auth'

import {RevokeId} from '#revokes/contract.ts'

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

// A key as the keys page lists it.
export class AiKeyEntry extends Schema.Class<AiKeyEntry, {readonly brand: unique symbol}>('gateway/AiKeyEntry')({
	id: AiKeyId,
	last4: Schema.String,
	lastStatus: Schema.OptionFromNullOr(Schema.Int),
	provider: AiProvider
}) {}

// What a saved key's last answers say of it: nothing yet, or whether its provider took it.
export type KeyState = typeof KeyState.Type
export const KeyState = Schema.Literals(['Not set', 'Untested', 'Accepted', 'Refused'])

export function keyState(key: Option.Option<AiKeyEntry>): KeyState {
	return Option.match(key, {
		onNone: Function.constant('Not set'),
		onSome: entry =>
			Option.match(entry.lastStatus, {
				onNone: Function.constant<KeyState>('Untested'),
				onSome: status => (Array.contains(REFUSED_STATUSES, status) ? 'Refused' : 'Accepted')
			})
	})
}

// The status to keep from a provider's answer, when it says anything about the key: refused, or accepted for a call. A rate limit, a provider error or OpenCode's catalogue, which answers anyone, leaves the last one standing.
export function keyVerdict(method: string, status: number) {
	return Option.liftPredicate(
		status,
		found => Array.contains(REFUSED_STATUSES, found) || (method === 'POST' && found >= 200 && found < 300)
	)
}

// A key is saved unless there is none to say anything of.
export function isSaved(row: FixedKeyRow) {
	return row.state !== 'Not set'
}

export type FixedKeyRow = {
	readonly masked: string
	readonly name: string
	readonly provider: AiProvider
	readonly state: KeyState
}

// Always lists all three fixed providers, masked when present.
export function fixedKeyRows(keys: readonly AiKeyEntry[]): readonly FixedKeyRow[] {
	const byProvider = HashMap.fromIterable(Array.map(keys, entry => Tuple.make(entry.provider, entry)))
	return Array.map(AiProvider.literals, provider => {
		const key = HashMap.get(byProvider, provider)
		return {
			masked: Option.match(key, {
				onNone: Function.constant(''),
				onSome: entry => (String.isEmpty(entry.last4) ? '••••' : `•••• ${entry.last4}`)
			}),
			name: PROVIDERS[provider].name,
			provider,
			state: keyState(key)
		} satisfies FixedKeyRow
	})
}

// A key as an agent sees it: whether it is saved and what its last call said of it, never any of its characters.
export class AiKeyState extends Schema.Class<AiKeyState, {readonly brand: unique symbol}>('gateway/AiKeyState')({
	name: Schema.String,
	provider: AiProvider,
	state: KeyState
}) {}

// The key a revoke takes or its Undo brings back, and that very revoke.
export const keyRevoke = {id: AiKeyId, provider: AiProvider, revoke: RevokeId}
export type KeyRevoke = Schema.Struct.Type<typeof keyRevoke>

export const AiProxyRpcs = RpcGroup.make(
	Rpc.make('ai-proxy.key', {error: AuthError, stream: true, success: Schema.Array(AiKeyEntry)}),
	// Both name the key, so neither ever reaches the one saved in its place.
	Rpc.make('ai-proxy.removeKey', {error: AuthError, payload: keyRevoke}),
	Rpc.make('ai-proxy.restoreKey', {error: AuthError, payload: keyRevoke}),
	Rpc.make('ai-proxy.setKey', {error: AuthError, payload: AiSetKey})
).middleware(RpcMember)

// A provider credential; the secret never returns to the page.
export class AiKey extends Model.Class<AiKey>('AiKey')({
	keyId: AiKeyId,
	last4: Schema.String,
	lastStatus: Model.FieldOption(Schema.Int),
	owner: Model.Sensitive(User.fields.id),
	provider: AiProvider,
	secret: Model.Sensitive(Schema.RedactedFromValue(AiKeySecret))
}) {
	static readonly table = 'ai_keys'
}

// A key just revoked, kept until `deleteAt` for Undo alone: nothing calls with it, and it takes its own id as the row's.
export class RevokedKey extends Model.Class<RevokedKey>('RevokedKey')({
	...Struct.omit(AiKey.fields, ['keyId']),
	deleteAt: Schema.DateTimeUtcFromMillis,
	id: AiKeyId,
	revokeId: RevokeId
}) {
	static readonly table = 'revoked_keys'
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
