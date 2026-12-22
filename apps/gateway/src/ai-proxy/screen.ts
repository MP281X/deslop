import {Array, Predicate, Option, Redacted, Result, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {UserId} from '@deslop/runtime/shared/auth'

import {GatewayReadFailure} from '#reads'

import {AiKeyEntry, AiKeySecret, AiProvider, AiSetKey, PROVIDERS, keyProvider} from './contract.ts'
import type {FixedKeyRow} from './contract.ts'

// A key's line on every surface: what its last call said of it, then the masked key when there is one.
export function keyLine(key: FixedKeyRow) {
	return {
		line: pipe([key.state, key.masked], Array.filter(String.isNonEmpty), Array.join(' · ')),
		refused: key.state === 'Refused'
	}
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

export function replaceWords(provider: AiProvider, options: {readonly saved: boolean}) {
	const meta = PROVIDERS[provider]
	const verb = options.saved ? 'Replace' : 'Add'
	return {
		field: `New ${meta.name} key`,
		hint: `Paste a key starting with ${meta.prefix}`,
		revoke: `Revoke ${meta.name} key`,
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
