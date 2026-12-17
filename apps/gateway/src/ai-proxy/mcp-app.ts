import {Array, Option, Schema} from 'effect'

import {Button} from '@deslop/components/web/controls'
import type {WebHost} from '@deslop/components/web/page'
import {Chip, Mark} from '@deslop/components/web/status'
import {Cell, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {AiKeyState, AiProvider} from './contract.ts'

const COLUMNS = {
	action: {end: true, label: '', width: 'max-content'},
	provider: {label: 'Provider', width: 'minmax(0, 1fr)'},
	state: {label: 'Key', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

export const KEYS: AppUri = 'ui://gateway/ai-keys'

export type CallArgs = typeof CallArgs.Type
// A button's arguments, as the JSON the page passes back.
export const CallArgs = Schema.fromJsonString(Schema.Unknown)

// A saved key's button: Remove asks once more in place, naming the provider, with Keep beside it.
function actions(h: WebHost, key: AiKeyState, options: {readonly asking: boolean; readonly calls: KeyCalls}) {
	if (!key.saved) return undefined
	if (!options.asking) {
		return Button(h)
			.attrs({'aria-label': `Remove ${key.name} key`, 'data-args': options.calls.ask, 'data-call': 'ai_key_rows'})
			.children('Remove')
	}
	return [
		Button(h).key('keep').attrs({'data-args': options.calls.keep, 'data-call': 'ai_key_rows'}).children('Keep'),
		Button(h, {variant: 'danger'})
			.key('remove')
			.attrs({'data-args': options.calls.remove, 'data-call': 'remove_ai_key_rows'})
			.children(`Remove ${key.name} key`)
	]
}

// What a key's buttons send, as the JSON the page passes back: ask before removing, keep it, and remove it.
export type KeyCalls = {readonly ask: string; readonly keep: string; readonly remove: string}

export function keyCalls(provider: AiProvider) {
	return Schema.encodeEffect(Schema.Struct({ask: CallArgs, keep: CallArgs, remove: CallArgs}))({
		ask: {remove: provider},
		keep: {},
		remove: {provider}
	})
}

// The three providers as list_ai_keys answers them, drawn with the web's table and chips; a saved key is removable in place.
export function keysView(
	h: WebHost,
	keys: readonly (readonly [key: AiKeyState, calls: KeyCalls])[],
	options: {readonly asking: Option.Option<AiProvider>}
) {
	return Table(h, {
		columns: [COLUMNS.provider, COLUMNS.state, COLUMNS.action],
		key: 'keys',
		label: 'AI keys',
		rows: Array.map(keys, entry => {
			const key = entry[0]
			return TableRow(h, {key: key.provider}).children(
				Cell(h, COLUMNS.provider, {name: true}).children(Mark(h, {brand: key.provider}), Text(h, {text: key.name})),
				// Why the provider refused the key, else whether it is saved.
				Cell(h, COLUMNS.state).children(
					Chip(
						h,
						Option.match(key.problem, {
							onNone: () =>
								key.saved
									? ({label: 'Saved', tone: 'healthy'} as const)
									: ({label: 'Not set', tone: 'inactive'} as const),
							onSome: label => ({label, tone: 'error'}) as const
						})
					)
				),
				Cell(h, COLUMNS.action).children(
					actions(h, key, {asking: Option.contains(options.asking, key.provider), calls: entry[1]})
				)
			)
		})
	})
}

// The person's three provider keys in T3, removable from the reply.
export const keysResource = layerMcpView({name: 'AI keys', tool: 'list_ai_keys', uri: KEYS})
