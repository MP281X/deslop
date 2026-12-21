import {Array, Effect, Option, Predicate, Record, Schema, Stream, pipe} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'

import {readingOf} from '@deslop/components/format'

import {writeProblem} from '#reads'

import {Handset, TripsReads} from '#board/screen.ts'
import {DocumentId} from '#flights/contract.ts'

// What the ticket's page says while its file opens, on the web and the iPhone.
export const OPENING_TICKET = readingOf('ticket')
// A ticket that can't show, worded alike on the web and the iPhone: kept only online, or failed to open.
export const TICKET_WORDS = {failed: 'Couldn’t open ticket', offline: 'Unavailable offline'} as const

export type Preview = typeof Preview.Type
export const Preview = UiSchema.TaggedEnum({
	Failed: {message: Schema.String},
	Loading: {},
	Ready: {pages: Schema.Array(Schema.String), uri: Schema.String}
})

export type PreviewMessage = typeof PreviewMessage.Type
export const PreviewMessage = UiSchema.TaggedEnum({
	Read: {id: DocumentId, result: Preview},
	Reset: {},
	Scanned: {id: DocumentId, src: Schema.Option(Schema.String)},
	Zoom: {code: Schema.Boolean, id: Schema.Option(DocumentId)}
})

// Keep the local file or object URL for exactly the time its document is in view.
const preview = Effect.fnUntraced(
	function* (id: DocumentId) {
		const device = yield* Handset
		const reads = yield* TripsReads
		return yield* device.previewDocument(id, reads.document(id), reads.rendered(id))
	},
	Effect.matchCause({
		onFailure: cause => Preview.Failed({message: writeProblem(cause)}),
		onSuccess: result => Preview.Ready(result)
	}),
	(effect, id) => Effect.map(effect, result => PreviewMessage.Read({id, result})),
	Stream.fromEffect,
	Stream.concat(Stream.never),
	Stream.scoped
)

// The page stays leased through a change of trains. Only its code comes and goes.
const scan = Effect.fnUntraced(
	function* (id: DocumentId, ticket: {pages: readonly string[]; uri: string}) {
		const device = yield* Handset
		return PreviewMessage.Scanned({id, src: yield* device.ticketCode(ticket)})
	},
	Stream.fromEffect,
	Stream.concat(Stream.never),
	Stream.scoped
)

export const TicketPreview = Component.define({
	message: PreviewMessage,
	model: Schema.Struct({
		code: Schema.Boolean,
		codes: Schema.Record(Schema.String, Schema.Option(Schema.String)),
		results: Schema.Record(Schema.String, Preview),
		zoomed: Schema.Option(DocumentId)
	}),
	name: 'TripsTicketPreview',
	props: Schema.Struct({departure: Schema.Array(DocumentId), ids: Schema.Array(DocumentId), local: Schema.Boolean}),
	restore: false
}).make({
	init: () => ({code: false, codes: {}, results: {}, zoomed: Option.none()}),
	onPropsChange: () => PreviewMessage.Reset(),
	parts: (p, model) => {
		function result(id: DocumentId) {
			return model.results[id] ?? Preview.Loading()
		}
		return {
			close: p.part((el, event: string) => el.on(event, PreviewMessage.Zoom({code: false, id: Option.none()}))),
			code: model.code,
			// A smaller file can finish first. Wait for earlier candidates to avoid swapping codes in front of a scanner.
			gate: pipe(
				p.props.departure,
				Array.takeWhile(id => Preview.is('Failed')(result(id)) || Predicate.isNotUndefined(model.codes[id])),
				Array.findFirst(id => Option.map(model.codes[id] ?? Option.none<string>(), src => ({id, src})))
			),
			result,
			source: (id: DocumentId) => model.codes[id] ?? Option.none<string>(),
			zoom: p.part((el, event: string, id: DocumentId, code: boolean) =>
				el.on(event, PreviewMessage.Zoom({code, id: Option.some(id)}))
			),
			zoomed: model.zoomed
		}
	},
	subscriptions: $ => [
		...Array.map($.props.ids, id => {
			const found = $.model.results[id]
			return Predicate.isNotUndefined(found) && Preview.is('Failed')(found)
				? undefined
				: Subscription.make(`preview:${id}`, preview(id))
		}),
		...Array.map($.props.departure, id => {
			const found = $.model.results[id]
			return Predicate.isNotUndefined(found) && Preview.is('Ready')(found)
				? Subscription.make(`code:${id}`, scan(id, found))
				: undefined
		})
	],
	update: {
		Read: ($, message) =>
			Array.contains($.props.ids, message.id)
				? $.evolve({results: Record.set($.model.results, message.id, message.result)})
				: $,
		Reset: $ =>
			$.evolve({
				codes: Record.filter($.model.codes, (_, id) => Array.some($.props.departure, key => key === id)),
				results: Record.filter(
					$.model.results,
					(result, id) => Array.some($.props.ids, key => key === id) && ($.props.local || !Preview.is('Failed')(result))
				),
				zoomed: Option.filter($.model.zoomed, id => Array.contains($.model.code ? $.props.departure : $.props.ids, id))
			}),
		Scanned: ($, message) =>
			Array.contains($.props.departure, message.id)
				? $.evolve({codes: Record.set($.model.codes, message.id, message.src)})
				: $,
		Zoom: ($, message) => $.evolve({code: message.code, zoomed: message.id})
	}
})
