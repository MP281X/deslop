import {Array, Option, Predicate, Redacted, Result, Schema} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {UserId} from '@deslop/runtime/shared/auth'

import {GatewayReadFailure, readValue} from '#reads'

import {AiKeyEntry, AiKeySecret, AiProvider, AiSetKey, PROVIDERS, fixedKeyRows, keyProvider} from './contract.ts'
import type {FixedKeyRow} from './contract.ts'

// A key's state in one word on every surface: why the provider refused it, else whether it is saved.
export function keyStatus(key: {readonly problem: Option.Option<string>; readonly saved: boolean}) {
	return Option.match(key.problem, {
		onNone: () =>
			key.saved ? ({label: 'Saved', tone: 'healthy'} as const) : ({label: 'Not set', tone: 'inactive'} as const),
		onSome: label => ({label, tone: 'error'}) as const
	})
}

export function inputValue(payload: unknown) {
	if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) return Option.some(payload.value)
	return Option.none<string>()
}

// A key pasted whole grows the field by at least this much at once; typing never does.
export const PASTED_LENGTH = 20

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

export function keysOf(keys: KeysRead) {
	return Option.match(readValue(keys), {onNone: Array.empty<FixedKeyRow>, onSome: fixedKeyRows})
}

export function replaceWords(provider: AiProvider, options: {readonly saved?: boolean} = {}) {
	const meta = PROVIDERS[provider]
	const verb = options.saved === false ? 'Add' : 'Replace'
	return {
		field: `New ${meta.name} key`,
		hint: `Paste a key starting with ${meta.prefix}`,
		// What the key's row says while the new key is on its way.
		saving: 'Saving…',
		submit: verb,
		title: `${verb} ${meta.name} key`
	}
}

// Validates that a pasted or submitted secret matches the fixed provider being replaced.
export function replaceOutcome(provider: AiProvider, value: string): Result.Result<AiSetKey, string> {
	if (Schema.is(AiKeySecret)(value) && keyProvider(value) === provider) {
		return Result.succeed(AiSetKey.make({secret: Redacted.make(value)}))
	}
	return Result.fail(`Paste an ${PROVIDERS[provider].name} key (${PROVIDERS[provider].prefix}).`)
}
