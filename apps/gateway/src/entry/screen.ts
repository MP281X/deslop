import {Option, Redacted, Result, Schema} from 'effect'

import {Url} from 'effect/http'

import type {TimeFrame} from '@deslop/runtime/shared/time'

import {Action} from '#reads'

import {AiKeySecret, AiProvider, keyProvider} from '#ai-proxy/contract.ts'
import {PROVIDERS} from '#ai-proxy/screen.ts'

// A key pasted whole grows the field by at least this much at once; typing never does.
export const PASTED_LENGTH = 20

// The sheet a key or a server is pasted into: the list's Add, which takes either, or one key's Replace, which takes that provider's key alone.
export type EntrySheet = typeof EntrySheet.Type
export const EntrySheet = Schema.TaggedUnion({Add: {}, Replace: {provider: AiProvider}})

// What a submitted entry does: the action it runs, or why it is refused. A key's Replace refuses a server's address and another provider's key, which would leave the refused key in place.
export function entryOutcome(
	open: {readonly period: TimeFrame; readonly sheet: Option.Option<EntrySheet>},
	value: string
): Result.Result<Action, string> {
	const entry = Redacted.make(value)
	const replaced = Option.flatMap(open.sheet, sheet =>
		EntrySheet.match(sheet, {Add: () => Option.none<AiProvider>(), Replace: found => Option.some(found.provider)})
	)
	const key = Option.liftPredicate(value, Schema.is(AiKeySecret))
	return Option.match(replaced, {
		onNone: () => {
			if (Option.isSome(key)) return Result.succeed(Action.cases.SaveKey.make({input: {secret: entry}}))
			if (Result.isFailure(Url.fromString(value))) {
				return Result.fail(
					'Enter a full HTTPS MCP URL, an OpenCode key (oc_sk_), an Anthropic key (sk-ant-), or an OpenAI key (sk-).'
				)
			}
			return Result.succeed(Action.cases.AddServer.make({period: open.period, url: entry}))
		},
		onSome: provider => {
			if (Option.exists(key, secret => keyProvider(secret) === provider)) {
				return Result.succeed(Action.cases.SaveKey.make({input: {secret: entry}}))
			}
			return Result.fail(`Paste an ${PROVIDERS[provider].name} key (${PROVIDERS[provider].prefix}).`)
		}
	})
}
