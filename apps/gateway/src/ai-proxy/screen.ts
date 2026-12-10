import type {DateTime} from 'effect'
import {Array, Function, HashMap, Option, Result, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {RowData} from '@deslop/components/row'

import {GatewayReadFailure} from '#reads'

import {AiKeyEntry} from './contract.ts'
import type {AiProvider} from './contract.ts'

const REFUSED_STATUSES = [401, 403]
const PROVIDER_ORDER: readonly AiProvider[] = ['openai', 'anthropic', 'opencode']
export const PROVIDERS = {
	anthropic: {name: 'Anthropic', prefix: 'sk-ant-'},
	openai: {name: 'OpenAI', prefix: 'sk-'},
	opencode: {name: 'OpenCode', prefix: 'oc_'}
} satisfies Record<AiProvider, {name: string; prefix: string}>

const KeysRead = AsyncResult.Schema({error: GatewayReadFailure, success: Schema.Array(AiKeyEntry)})

export const aiProxyFields = {keys: KeysRead}
export const aiProxyMessages = {Keys: {result: KeysRead}}

export type KeyRow = {
	readonly addedAt: DateTime.Utc
	readonly item: RowData<`key:${AiProvider}`>
	// The key as shown anywhere: its provider's prefix and last four characters.
	readonly masked: string
	readonly provider: AiProvider
	readonly refused: boolean
}

export function keyRows(keys: readonly AiKeyEntry[]): readonly KeyRow[] {
	const byProvider = HashMap.fromIterable(Array.map(keys, key => [key.provider, key] as const))
	return Array.filterMap(PROVIDER_ORDER, provider =>
		pipe(
			byProvider,
			HashMap.get(provider),
			Result.fromOption(Function.constVoid),
			Result.map(key => {
				const refused = Option.exists(key.lastStatus, status => Array.contains(REFUSED_STATUSES, status))
				const masked = `${PROVIDERS[key.provider].prefix}…${key.last4}`
				return {
					addedAt: key.addedAt,
					item: {
						id: `key:${provider}`,
						line: '',
						overline: Option.none(),
						problem: Option.liftPredicate({reason: `Key refused · ${masked}`, status: 'error' as const}, () => refused),
						summary: Option.none(),
						title: PROVIDERS[provider].name,
						trailing: Option.some(key.last4)
					},
					masked,
					provider,
					refused
				}
			})
		)
	)
}
