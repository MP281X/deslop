import {Option, Redacted, Result, Schema} from 'effect'

import {Url} from 'effect/http'

import {Control} from '@deslop/components/model'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {Action} from '#reads'

import {AiKeySecret, AiProvider, AiSetKey, keyProvider} from '#ai-proxy/contract.ts'
import {PROVIDERS} from '#ai-proxy/screen.ts'

// A key pasted whole grows the field by at least this much at once; typing never does.
export const PASTED_LENGTH = 20

export type AddChoice = typeof AddChoice.Type
export const AddChoice = Schema.Literals(['add-key', 'add-server'])

export const ADD_ITEMS = [
	Control.cases.Command.make({id: 'add-key', label: 'Add Key'}),
	Control.cases.Command.make({id: 'add-server', label: 'Add Server'})
]

export function addMenu(options: {readonly writable: boolean}) {
	return Control.cases.Menu.make({
		disabled: !options.writable,
		id: 'add',
		items: ADD_ITEMS,
		label: 'Add',
		primary: true,
		symbol: Option.some('plus')
	})
}

export type EntrySheet = typeof EntrySheet.Type
export const EntrySheet = Schema.TaggedUnion({Key: {}, Replace: {provider: AiProvider}, Server: {}})

// A refused key stays masked. A server address stays visible for correction.
export function entryContent(sheet: EntrySheet) {
	return EntrySheet.isAnyOf(['Server'])(sheet) ? 'url' : 'key'
}

export function entryOutcome(
	open: {readonly period: TimeFrame; readonly sheet: EntrySheet},
	value: string
): Result.Result<Action, string> {
	const entry = Redacted.make(value)
	const key = Option.liftPredicate(value, Schema.is(AiKeySecret))
	if (EntrySheet.isAnyOf(['Server'])(open.sheet)) {
		const url = Url.fromString(value)
		if (Option.isSome(key) || Result.isFailure(url) || url.success.protocol !== 'https:') {
			return Result.fail('Enter an HTTPS MCP server URL.')
		}
		return Result.succeed(Action.cases.AddServer.make({period: open.period, url: entry}))
	}
	if (EntrySheet.isAnyOf(['Replace'])(open.sheet)) {
		const provider = open.sheet.provider
		if (!Option.exists(key, secret => keyProvider(secret) === provider)) {
			return Result.fail(`Paste an ${PROVIDERS[provider].name} key (${PROVIDERS[provider].prefix}).`)
		}
	} else if (Option.isNone(key)) {
		return Result.fail('Enter an OpenCode, Anthropic or OpenAI key.')
	}
	return Result.succeed(Action.cases.SaveKey.make({input: AiSetKey.make({secret: entry})}))
}

export function entryWords(sheet: EntrySheet) {
	return EntrySheet.match(sheet, {
		Key: () => ({field: 'Provider key', hint: 'Paste an AI provider key', submit: 'Add', title: 'Add Key'}),
		Replace: found => {
			const provider = PROVIDERS[found.provider]
			return {
				field: `New ${provider.name} key`,
				hint: `Paste a key starting with ${provider.prefix}`,
				submit: 'Replace',
				title: `Replace ${provider.name} Key`
			}
		},
		Server: () => ({field: 'MCP server URL', hint: 'https://example.com/mcp', submit: 'Add', title: 'Add Server'})
	})
}
