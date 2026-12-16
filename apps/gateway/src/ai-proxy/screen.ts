import {Array, HashMap, Option, Predicate, Redacted, Result, Schema, String, Tuple, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {UserId} from '@deslop/runtime/shared/auth'

import {GatewayReadFailure, readValue} from '#reads'

import {AiKeyEntry, AiKeySecret, AiProvider, AiSetKey, keyProvider} from './contract.ts'

const REFUSED_STATUSES = [401, 403]

export function inputValue(payload: unknown) {
	if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) return Option.some(payload.value)
	return Option.none<string>()
}

// A key pasted whole grows the field by at least this much at once; typing never does.
export const PASTED_LENGTH = 20

// Each fixed provider's name and required secret prefix.
export const PROVIDERS = {
	anthropic: {name: 'Anthropic', prefix: 'sk-ant-'},
	openai: {name: 'OpenAI', prefix: 'sk-'},
	opencode: {name: 'OpenCode', prefix: 'oc_sk_'}
} as const satisfies Record<AiProvider, {readonly name: string; readonly prefix: string}>

export type KeyEntryDraft = typeof KeyEntryDraft.Type
export const KeyEntryDraft = Schema.Redacted(Schema.String)

export type KeysRead = typeof KeysRead.Type
export const KeysRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(AiKeyEntry)})

export const keysFields = {
	keyBusy: Schema.Boolean,
	keyDraft: Schema.OptionFromOptional(KeyEntryDraft),
	keyError: Schema.OptionFromOptional(Schema.String),
	keyVersion: Schema.Int,
	keys: KeysRead,
	replacing: Schema.OptionFromOptional(AiProvider)
}

export const keysMessages = {
	DismissReplaceKey: {},
	KeyEdited: {entry: KeyEntryDraft, submit: Schema.Boolean},
	KeySaveFailed: {error: Schema.String, viewer: UserId},
	KeySaved: {viewer: UserId},
	Keys: {result: KeysRead, viewer: UserId},
	OpenReplaceKey: {provider: AiProvider}
}

export type FixedKeyRow = {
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
						masked: 'Not set',
						name: PROVIDERS[provider].name,
						problem: Option.none(),
						provider,
						saved: false
					}) satisfies FixedKeyRow,
				onSome: entry => {
					const refused = Option.filter(entry.lastStatus, status => Array.contains(REFUSED_STATUSES, status))
					return {
						masked: String.isEmpty(entry.last4) ? '••••' : `•••• ${entry.last4}`,
						name: PROVIDERS[provider].name,
						problem: Option.map(refused, status => `Key refused (${status})`),
						provider,
						saved: true
					} satisfies FixedKeyRow
				}
			})
		)
	)
}

export function keysOf(keys: KeysRead) {
	return Option.match(readValue(keys), {onNone: Array.empty<FixedKeyRow>, onSome: fixedKeyRows})
}

export function replaceWords(provider: AiProvider) {
	const meta = PROVIDERS[provider]
	return {
		field: `New ${meta.name} key`,
		hint: `Paste a key starting with ${meta.prefix}`,
		submit: 'Replace',
		title: `Replace ${meta.name} key`
	}
}

// Validates that a pasted or submitted secret matches the fixed provider being replaced.
export function replaceOutcome(provider: AiProvider, value: string): Result.Result<AiSetKey, string> {
	if (Schema.is(AiKeySecret)(value) && keyProvider(value) === provider) {
		return Result.succeed(AiSetKey.make({secret: Redacted.make(value)}))
	}
	return Result.fail(`Paste an ${PROVIDERS[provider].name} key (${PROVIDERS[provider].prefix}).`)
}
