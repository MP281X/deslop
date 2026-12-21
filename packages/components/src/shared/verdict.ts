import type {DateTime} from 'effect'
import {Array, Function, Option, Schema, String, pipe} from 'effect'

import {STATUS, countFormat, inZone, listOf, nounOf} from './format.ts'

// The names a verdict's line spells out before it counts the rest.
const NAMED = 3

// What a home's verdict row says while nothing needs a look.
export const EVERYTHING_OK = 'Everything ok'

// The row a home leads with on every surface, always in its place so nothing under it moves: `Everything ok`, or how many things need a look and their names.
export class Verdict extends Schema.Class<Verdict, {readonly brand: unique symbol}>('components/Verdict')({
	line: Schema.String,
	ok: Schema.Boolean,
	title: Schema.String
}) {}

// The verdict over what needs a look, by name: `2 need a look` over `api and worker`, or `Everything ok` with no line.
export function verdictOf(names: readonly string[]) {
	if (Array.isReadonlyArrayEmpty(names)) return Verdict.make({line: '', ok: true, title: EVERYTHING_OK})
	const rest = names.length - NAMED
	return Verdict.make({
		line:
			rest > 0
				? `${pipe(names, Array.take(NAMED), Array.join(', '))} and ${countFormat.format(rest)} more`
				: listOf(names),
		ok: false,
		title: `${countFormat.format(names.length)} ${nounOf(names.length, 'needs', 'need')} a look`
	})
}

// How current a page's figures are: streaming, last read at a time while the stream is away, never read on this device and unreachable, or still waiting for its first answer, which says nothing rather than Offline.
export type Freshness = typeof Freshness.Type
export const Freshness = Schema.TaggedUnion({Live: {}, Offline: {}, Updated: {at: Schema.DateTimeUtc}, Waiting: {}})

// When figures were last current, by the clock that read them, such as a station's: `Updated 06:10`, as the header line says it.
export function updatedAt(clock: string) {
	return `Updated ${clock}`
}

// The line under every page's title: its freshness, then up to three facts that hold, such as `Live · 16 cores · 64 GB`. A page still waiting for its first answer leads with its facts alone.
export function headLine(freshness: Freshness, facts: readonly string[]) {
	return Array.join(
		[
			...Freshness.match(freshness, {
				Live: () => [STATUS.live],
				Offline: Function.constant(['Offline']),
				Updated: updated => [updatedAt(inZone(updated.at, 'minute'))],
				Waiting: Function.constant([])
			}),
			...pipe(facts, Array.filter(String.isNonEmpty), Array.take(3))
		],
		' · '
	)
}

// The freshness of a read that streams: live while it does, else when it last answered, else waiting while its first answer is on its way, else offline.
export function freshnessOf(options: {
	readonly live: boolean
	readonly updated: Option.Option<DateTime.Utc>
	// No answer has come yet, and none was saved: a cold start says nothing until the first one lands.
	readonly waiting?: boolean | undefined
}) {
	if (options.live) return Freshness.cases.Live.make({})
	return Option.match(options.updated, {
		onNone: () => (options.waiting === true ? Freshness.cases.Waiting.make({}) : Freshness.cases.Offline.make({})),
		onSome: at => Freshness.cases.Updated.make({at})
	})
}
