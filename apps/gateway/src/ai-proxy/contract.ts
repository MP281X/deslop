import {Schema, String, Struct} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError, RpcMember, User} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

export type AiProvider = typeof AiProvider.Type
export const AiProvider = Schema.Literals(['opencode', 'anthropic', 'openai'])
export type AiKeySecret = typeof AiKeySecret.Type
export const AiKeySecret = Schema.String.check(
	Schema.isPattern(/^(?:oc_sk_|sk-)[A-Za-z0-9_-]+$/u, {
		message: 'Enter an OpenCode (oc_sk_), Anthropic (sk-ant-), or OpenAI (sk-) key.'
	})
)

// One saved key, which the calls made with it name; a replaced key gets a new one.
export const AiKeyId = Schema.NonEmptyString.pipe(Schema.brand('AiKeyId'))

export function keyProvider(secret: AiKeySecret): AiProvider {
	if (String.startsWith(secret, 'oc_sk_')) return 'opencode'
	if (String.startsWith(secret, 'sk-ant-')) return 'anthropic'
	return 'openai'
}

export class AiSetKey extends Schema.Opaque<AiSetKey, {readonly brand: unique symbol}>()(
	Schema.Struct({secret: Schema.RedactedFromValue(AiKeySecret)})
) {}

export type AiKeyItem = typeof AiKeyItem.Type
export const AiKeyItem = Schema.Struct({
	last4: Schema.String,
	lastStatus: Schema.OptionFromNullOr(Schema.Int),
	provider: AiProvider
})

// A key as the keys page lists it, with when it was saved, so the open Duo's second pane opens the newest.
export class AiKeyEntry extends Schema.Opaque<AiKeyEntry, {readonly brand: unique symbol}>()(
	Schema.Struct({...AiKeyItem.fields, addedAt: DateTimeUtcFromFiniteMillis})
) {}

export const AiProxyRpcs = RpcGroup.make(
	Rpc.make('ai-proxy.key', {error: AuthError, stream: true, success: Schema.Array(AiKeyEntry)}),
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

export type AiKeyIdentity = typeof AiKeyIdentity.Type
export const AiKeyIdentity = Schema.Struct(Struct.pick(AiKey.fields, ['keyId', 'owner', 'provider']))

// A request Gateway answers itself, without reaching the provider.
export class AiRefusalError extends Schema.TaggedError<AiRefusalError, {readonly brand: unique symbol}>()(
	'AiRefusalError',
	{message: Schema.String, status: Schema.Int}
) {}

export type JsonBody = typeof JsonBody.Type
// An inference request's body, as both the model policy and the provider read it.
export const JsonBody = Schema.JsonObject
