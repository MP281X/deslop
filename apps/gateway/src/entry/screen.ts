import {Option, Redacted, Result, Schema, String} from 'effect'

import {Control} from '@deslop/components/model'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {Action} from '#reads'

import {AiKeySecret, AiProvider, AiSetKey, keyProvider} from '#ai-proxy/contract.ts'
import {PROVIDERS} from '#ai-proxy/screen.ts'
import {ServerUrl} from '#connections/contract.ts'

const ADD_KEY = 'Add key'
const ADD_SERVER = 'Add server'
export const REPLACE = 'Replace'
export const ADD = 'Add'

// A key pasted whole grows the field by at least this much at once; typing never does.
export const PASTED_LENGTH = 20

export type AddChoice = typeof AddChoice.Type
export const AddChoice = Schema.Literals(['add-key', 'add-server'])

export const ADD_ITEMS = [
	Control.cases.Command.make({id: 'add-key', label: ADD_KEY, symbol: Option.some('key')}),
	Control.cases.Command.make({id: 'add-server', label: ADD_SERVER, symbol: Option.some('server.rack')})
]

// Native fields keep the same keyboard and masking for the entire edit. The web's inline field accepts either.
export type EntrySheet = typeof EntrySheet.Type
export const EntrySheet = Schema.TaggedUnion({Key: {}, Replace: {provider: AiProvider}, Server: {}})

export function entryWords(sheet: EntrySheet) {
	return EntrySheet.match(sheet, {
		Key: () => ({field: 'Provider key', hint: 'oc_sk_…, sk-ant-… or sk-…', submit: ADD, title: ADD_KEY}),
		Replace: found => {
			const provider = PROVIDERS[found.provider]
			return {
				field: `New ${provider.name} key`,
				hint: `Paste a key starting with ${provider.prefix}`,
				submit: REPLACE,
				title: `Replace ${provider.name} key`
			}
		},
		Server: () => ({field: 'MCP server URL', hint: 'https://example.com/mcp', submit: ADD, title: ADD_SERVER})
	})
}

// How the field draws its draft: masked as a key, or plainly as an address so a refused one can be corrected. A key's Replace takes a key alone; the Add field shows its draft only once it has a character no key has and does not begin as one, so a mistyped or refused key stays masked.
export type EntryContent = typeof EntryContent.Type
export const EntryContent = Schema.Literals(['key', 'url'])
export function entryContent(sheet: Option.Option<EntrySheet>, draft: string): EntryContent {
	if (Option.isSome(sheet)) return Option.exists(sheet, EntrySheet.isAnyOf(['Server'])) ? 'url' : 'key'
	const value = String.trim(draft)
	if (Option.isSome(String.match(value, /^(?:oc_|sk-|sk_)/iu)) || Option.isNone(String.match(value, /[./:]/u))) {
		return 'key'
	}
	return 'url'
}

// What a submitted entry does: the action it runs, or why it is refused. A key's Replace refuses a server's address and another provider's key, which would leave the refused key in place.
export function entryOutcome(
	open: {readonly period: TimeFrame; readonly sheet: Option.Option<EntrySheet>},
	value: string
): Result.Result<Action, string> {
	const entry = Redacted.make(value)
	const replaced = Option.flatMap(open.sheet, sheet =>
		EntrySheet.match(sheet, {
			Key: () => Option.none<AiProvider>(),
			Replace: found => Option.some(found.provider),
			Server: () => Option.none<AiProvider>()
		})
	)
	const key = Option.liftPredicate(value, Schema.is(AiKeySecret))
	return Option.match(replaced, {
		onNone: () => {
			const server = Option.exists(open.sheet, EntrySheet.isAnyOf(['Server']))
			if (Option.exists(open.sheet, EntrySheet.isAnyOf(['Key'])) && Option.isNone(key)) {
				return Result.fail('Enter an OpenCode, Anthropic or OpenAI key.')
			}
			if (!server && Option.isSome(key)) {
				return Result.succeed(Action.cases.SaveKey.make({input: AiSetKey.make({secret: entry})}))
			}
			if (!Schema.is(ServerUrl)(value)) {
				if (server) return Result.fail('Enter an HTTPS MCP server URL.')
				return Result.fail(
					'Enter a full HTTPS MCP URL, an OpenCode key (oc_sk_), an Anthropic key (sk-ant-), or an OpenAI key (sk-).'
				)
			}
			return Result.succeed(Action.cases.AddServer.make({period: open.period, url: entry}))
		},
		onSome: provider => {
			if (Option.exists(key, secret => keyProvider(secret) === provider)) {
				return Result.succeed(Action.cases.SaveKey.make({input: AiSetKey.make({secret: entry})}))
			}
			return Result.fail(`Paste an ${PROVIDERS[provider].name} key (${PROVIDERS[provider].prefix}).`)
		}
	})
}
