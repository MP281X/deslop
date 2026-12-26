import {Array, Function, HashMap, Option, Schema, String, Struct, Tuple} from 'effect'

import {Model} from 'effect/schema'

import {TileId} from '@deslop/components/wall'
import {AccountRefusal} from '@deslop/runtime/shared/ai'
import {User} from '@deslop/runtime/shared/auth'

export type AiProvider = typeof AiProvider.Type
export const AiProvider = Schema.Literals(['anthropic', 'opencode'])
export type AiKeySecret = typeof AiKeySecret.Type
export const AiKeySecret = Schema.String.check(Schema.isPattern(/^(?:oc_sk_|sk-ant-)[A-Za-z0-9_-]+$/u))

// One saved key, which the calls made with it name; a replaced key gets a new one.
export type AiKeyId = typeof AiKeyId.Type
export const AiKeyId = Schema.NonEmptyString.pipe(Schema.brand('AiKeyId'))

// Each fixed provider's name and required secret prefix.
export const PROVIDERS = {
	anthropic: {name: 'Anthropic', prefix: 'sk-ant-'},
	opencode: {name: 'OpenCode', prefix: 'oc_sk_'}
} as const satisfies Record<AiProvider, {readonly name: string; readonly prefix: string}>

// Why a provider turns every call with a key away and what to do about it, as its tile, its alert and the apps that asked say it.
export const REFUSALS = {
	401: {
		cause: name => `${name} no longer takes your key in Gateway. Paste a new one.`,
		refused: 'refused',
		state: 'Refused',
		title: name => `${name} key stopped working`
	},
	402: {
		cause: name => `${name}’s credit or spending limit is used up. Top up or raise the limit.`,
		refused: 'refused, top up',
		state: 'Used up',
		title: name => `${name} credit or limit used up`
	}
} as const satisfies Record<
	AccountRefusal,
	{
		readonly cause: (name: string) => string
		readonly refused: string
		readonly state: KeyState
		readonly title: (name: string) => string
	}
>

// A key's tile on the wall; an app's name holds no underscore, so none is ever called this.
export function keyTile(provider: AiProvider) {
	return TileId.make(`key_${provider}`)
}

export function keyProvider(secret: AiKeySecret): AiProvider {
	return String.startsWith(secret, 'oc_sk_') ? 'opencode' : 'anthropic'
}

type KeyState = typeof KeyState.Type
// What a saved key's last answers say of it: nothing yet, that its provider took it, or why not.
export const KeyState = Schema.Literals(['Not set', 'Untested', 'Accepted', 'Refused', 'Used up'])

// A provider credential; the secret never returns to the page.
export class AiKey extends Model.Class<AiKey>('AiKey')({
	keyId: AiKeyId,
	last4: Schema.String,
	// What its provider last answered: an accepted call's own status, or the refusal it amounts to.
	lastStatus: Model.FieldOption(Schema.Int),
	owner: Model.Sensitive(User.fields.id),
	provider: AiProvider,
	// How many calls in a row its provider refused, and since when; an accepted one starts over.
	refusedCalls: Schema.Int,
	refusedSince: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	secret: Model.Sensitive(Schema.RedactedFromValue(AiKeySecret))
}) {
	static readonly table = 'ai_keys'
}

// A key as its tile shows it, masked. Each field is named, so one added to the key never reaches it by itself.
export class AiKeyEntry extends Schema.Class<AiKeyEntry, {readonly brand: unique symbol}>('gateway/AiKeyEntry')(
	Struct.pick(AiKey.fields, ['keyId', 'last4', 'lastStatus', 'provider', 'refusedCalls', 'refusedSince'])
) {}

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
					onSome: status => (Schema.is(AccountRefusal)(status) ? REFUSALS[status].state : 'Accepted')
				})
		})
		return {key, name: PROVIDERS[provider].name, provider, state}
	})
}
