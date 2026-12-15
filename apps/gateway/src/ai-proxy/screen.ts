import type {DateTime} from 'effect'
import {Array, HashMap, Option, Schema, String, Tuple, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {InkedBrand} from '@deslop/components/tokens'

import {GatewayReadFailure} from '#reads'

import {AiKeyEntry} from './contract.ts'
import type {AiProvider} from './contract.ts'

import {Flag} from '#gateway/shared.ts'

const REFUSED_STATUSES = [401, 403]
// Our own apps whose name is not its id's one plain word.
const APP_NAMES: Readonly<Record<string, string>> = {opm: 'OPM'}
// Each provider's name, and what its keys start with.
export const PROVIDERS = {
	anthropic: {name: 'Anthropic', prefix: 'sk-ant-'},
	openai: {name: 'OpenAI', prefix: 'sk-'},
	opencode: {name: 'OpenCode', prefix: 'oc_sk_'}
} satisfies Record<AiProvider, {name: string; prefix: string}>
// The order keys are listed and charted in.
export const PROVIDER_ORDER: readonly AiProvider[] = ['openai', 'anthropic', 'opencode']

export type KeysRead = typeof KeysRead.Type
export const KeysRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(AiKeyEntry)})

export const aiProxyFields = {keys: KeysRead}
export const aiProxyMessages = {Keys: {result: KeysRead}}

export type KeyRow = {
	readonly addedAt: DateTime.Utc
	// Why the key needs replacing, in a word beside its name.
	readonly flag: Option.Option<Flag>
	// The key as shown anywhere: its provider's prefix and last four characters.
	readonly masked: string
	readonly name: string
	// Why the key needs replacing, said beside it.
	readonly problem: Option.Option<string>
	readonly provider: AiProvider
	// Its last four characters, all a list row needs to tell it apart.
	readonly tail: string
}

// Each person holds at most one key per provider.
export function keyRows(keys: readonly AiKeyEntry[]): readonly KeyRow[] {
	const byProvider = HashMap.fromIterable(
		Array.map(keys, key => {
			const refused = Option.filter(key.lastStatus, status => Array.contains(REFUSED_STATUSES, status))
			const row = {
				addedAt: key.addedAt,
				flag: Option.map(refused, () => Flag.error('Rejected')),
				masked: `${PROVIDERS[key.provider].prefix}…${key.last4}`,
				name: PROVIDERS[key.provider].name,
				problem: Option.map(refused, status => `Key refused (${status})`),
				provider: key.provider,
				tail: `…${key.last4}`
			} satisfies KeyRow
			return Tuple.make(key.provider, row)
		})
	)
	return Array.getSomes(Array.map(PROVIDER_ORDER, provider => HashMap.get(byProvider, provider)))
}

// An app as its row names it: our own by its name, any other caller's id as title-cased words.
export function appName(app: string) {
	return (
		APP_NAMES[app] ??
		pipe(
			String.split(app, '-'),
			Array.map(word => String.capitalize(word)),
			Array.join(' ')
		)
	)
}

// A model as its row names it: Claude's by its family and version, as `claude-haiku-5-5` reads Claude Haiku 5.5, under its maker's logo; any other by its id, under OpenAI's where it is one of theirs.
export function modelOf(id: string): {readonly brand: Option.Option<InkedBrand>; readonly name: string} {
	const words = String.split(id, '-')
	if (words[0] === 'claude') {
		// A dated snapshot names the same model.
		const [family, version] = pipe(
			words,
			Array.filter(word => Option.isNone(String.match(word, /^\d{8}$/u))),
			Array.span(word => Option.isNone(String.match(word, /^\d+$/u)))
		)
		return {
			brand: Option.some('claude'),
			name: Array.join(
				[
					...Array.map(family, String.capitalize),
					...(Array.isReadonlyArrayNonEmpty(version) ? [Array.join(version, '.')] : [])
				],
				' '
			)
		}
	}
	if (Option.isSome(String.match(id, /^(?:gpt-|o\d)/u))) return {brand: Option.some('openai'), name: id}
	return {brand: Option.none(), name: id}
}
