import {Array, Option, Predicate, Redacted, Result, Schema} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {confirmTitle} from '@deslop/components/components'
import {UserId} from '@deslop/runtime/shared/auth'

import {GatewayReadFailure, readValue} from '#reads'

import {AiKeyEntry, AiKeySecret, AiProvider, AiSetKey, PROVIDERS, fixedKeyRows, keyProvider} from './contract.ts'
import type {FixedKeyRow} from './contract.ts'

// A key's line on every surface, its state first: Refused with the provider's status, Saved, or Not set, then the masked key when there is one.
export function keyLine(key: FixedKeyRow) {
	return Option.match(key.problem, {
		onNone: () => ({line: key.saved ? `Saved · ${key.masked}` : 'Not set', refused: false}),
		onSome: problem => ({line: `${problem} · ${key.masked}`, refused: true})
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
	replacing: Schema.OptionFromOptional(AiProvider),
	revoking: Schema.Boolean
}

export const keysMessages = {
	DismissReplaceKey: {},
	KeyEdited: {entry: KeyEntryDraft, submit: Schema.Boolean},
	KeySaveFailed: {error: Schema.String, viewer: UserId},
	KeySaved: {viewer: UserId},
	Keys: {result: KeysRead, viewer: UserId},
	OpenReplaceKey: {provider: AiProvider},
	RevokeKey: {}
}

export function keysOf(keys: KeysRead) {
	return Option.match(readValue(keys), {onNone: Array.empty<FixedKeyRow>, onSome: fixedKeyRows})
}

export function replaceWords(provider: AiProvider, options: {readonly saved: boolean}) {
	const meta = PROVIDERS[provider]
	const verb = options.saved ? 'Replace' : 'Add'
	return {
		field: `New ${meta.name} key`,
		hint: `Paste a key starting with ${meta.prefix}`,
		revoke: confirmTitle('Revoke', `${meta.name} key`),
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
