import {Array, Effect, Equal, Filter, Function, Option, Predicate, Record, Schema, Stream, pipe} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'

import {readingOf} from '@deslop/components/format'

import {writeProblem} from '#reads.ts'

import {Handset, TripsReads} from '#board/screen.ts'
import {DocumentId, RideId} from '#rides/contract.ts'
import {TicketCode} from '#tickets/shared.ts'

// What the ticket's page says while its file opens, on the web and the iPhone.
export const OPENING_TICKET = readingOf('ticket')

export const Preview = UiSchema.TaggedEnum({
	Failed: {message: Schema.String},
	Loading: {},
	// Each page as this host draws it, with whatever text it prints.
	Ready: {pages: Schema.Array(TicketCode), uri: Schema.String}
})

export const PreviewMessage = UiSchema.TaggedEnum({
	Read: {id: DocumentId, result: Preview},
	Reset: {},
	Scanned: {codes: Schema.Array(TicketCode), id: DocumentId},
	Zoom: {code: Schema.Option(TicketCode)}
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

const scan = Effect.fnUntraced(function* (id: DocumentId, ticket: {pages: readonly TicketCode[]; uri: string}) {
	const device = yield* Handset
	return PreviewMessage.Scanned({codes: yield* device.ticketCodes(ticket), id})
})

// One after another, so the phone stays quick. One that cannot be read now is read once its ride is opened.
const scanAhead = Effect.fnUntraced(
	function* (id: DocumentId) {
		const device = yield* Handset
		const reads = yield* TripsReads
		return yield* scan(id, yield* device.previewDocument(id, reads.document(id), reads.rendered(id)))
	},
	Effect.scoped,
	Effect.option
)

// The tickets of the trip on show: their pages, and the codes read off them once each and kept, so a trip looked at again shows its codes at once.
export const TicketPreview = Component.define({
	message: PreviewMessage,
	model: Schema.Struct({
		codes: Schema.Record(Schema.String, Schema.Array(TicketCode)),
		results: Schema.Record(Schema.String, Preview),
		// The ride that stood open when a code was opened over the page.
		ride: Schema.Option(RideId),
		zoomed: Schema.Option(TicketCode)
	}),
	name: 'TripsTicketPreview',
	props: Schema.Struct({
		ids: Schema.Array(DocumentId),
		// The tickets read ahead.
		likely: Schema.Array(DocumentId),
		// All there are: codes are kept as long.
		listed: Schema.Array(DocumentId),
		local: Schema.Boolean,
		ride: Schema.Option(RideId),
		// Whether the tickets not read yet are to be.
		wanted: Schema.Boolean
	}),
	restore: false
}).make({
	init: () => ({codes: {}, results: {}, ride: Option.none(), zoomed: Option.none()}),
	onPropsChange: () => PreviewMessage.Reset(),
	parts: (p, model) => {
		function result(id: DocumentId) {
			return model.results[id] ?? Preview.Loading()
		}
		return {
			close: p.part((el, event: string) => el.on(event, PreviewMessage.Zoom({code: Option.none()}))),
			// The codes on a ticket: none until it has been read, an empty list when it holds none or never opened.
			codes: (id: DocumentId) =>
				Option.orElse(Option.fromUndefinedOr(model.codes[id]), () =>
					Option.liftPredicate(Array.empty<TicketCode>(), () => Preview.is('Failed')(result(id)))
				),
			result,
			zoom: p.part((el, event: string, code: TicketCode) =>
				el.on(event, PreviewMessage.Zoom({code: Option.some(code)}))
			),
			zoomed: model.zoomed
		}
	},
	subscriptions: $ => [
		...pipe(
			$.props.ids,
			Array.filter(id => {
				const found = $.model.results[id]
				return Predicate.isUndefined(found) ? $.props.wanted : !Preview.is('Failed')(found)
			}),
			Array.map(id => Subscription.make(`preview:${id}`, preview(id)))
		),
		...Array.map($.props.ids, id => {
			const found = $.model.results[id]
			return Predicate.isNotUndefined(found) && Preview.is('Ready')(found) && Predicate.isUndefined($.model.codes[id])
				? Subscription.make(`code:${id}`, Stream.fromEffect(scan(id, found)))
				: undefined
		}),
		// Once the open ride's own are.
		Array.isReadonlyArrayNonEmpty($.props.likely) &&
		Array.every($.props.ids, id => {
			const found = $.model.results[id]
			return (
				!$.props.wanted ||
				Predicate.isNotUndefined($.model.codes[id]) ||
				(Predicate.isNotUndefined(found) && Preview.is('Failed')(found))
			)
		})
			? Subscription.make(
					`likely:${Array.join($.props.likely, ',')}`,
					pipe(
						$.props.likely,
						Array.filter(id => Predicate.isUndefined($.model.codes[id])),
						Stream.fromIterable,
						Stream.mapEffect(scanAhead),
						Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
						// Without one it may only have failed: its ride looks again.
						Stream.filter(message => Array.isReadonlyArrayNonEmpty(message.codes))
					)
				)
			: undefined
	],
	update: {
		Read: ($, message) =>
			Array.contains($.props.ids, message.id)
				? $.evolve({results: Record.set($.model.results, message.id, message.result)})
				: $,
		Reset: $ =>
			$.evolve({
				// Nobody's codes outlive the board that listed them, such as after a sign-out.
				codes: Record.filter($.model.codes, (_, id) => Array.some($.props.listed, key => key === id)),
				results: Record.filter(
					$.model.results,
					(result, id) => Array.some($.props.ids, key => key === id) && ($.props.local || !Preview.is('Failed')(result))
				),
				// A code closes with its ride, and with the ticket it was read off.
				zoomed: Option.filter(
					$.model.zoomed,
					code =>
						Equal.equals($.model.ride, $.props.ride) &&
						Array.some($.props.ids, id => Array.some($.model.codes[id] ?? [], found => found.src === code.src))
				)
			}),
		Scanned: ($, message) => $.evolve({codes: Record.set($.model.codes, message.id, message.codes)}),
		Zoom: ($, message) => $.evolve({ride: $.props.ride, zoomed: message.code})
	}
})
