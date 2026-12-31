import {Array, Effect, Equal, Option, Record, Schema, Stream, pipe} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'

import {readingOf} from '@deslop/components/format'
import {readCause} from '@deslop/runtime/client/pane'
import {press, pressOn} from '@deslop/runtime/client/parts'

import {Handset, TripsReads} from '#reads.ts'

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

const PreviewMessage = UiSchema.TaggedEnum({
	Read: {id: DocumentId, result: Preview},
	Reset: {},
	Scanned: {codes: Schema.Array(TicketCode), id: DocumentId},
	Zoom: {code: Schema.Option(TicketCode)}
})

// A ticket's file, for as long as its scope, then the codes read off it unless they are known.
function readTicket(id: DocumentId, options: {readonly known: boolean}) {
	return pipe(
		Effect.gen(function* () {
			const device = yield* Handset
			const reads = yield* TripsReads
			const file = yield* device.previewDocument(id, reads.document(id), reads.rendered(id))
			const codes = Effect.map(device.ticketCodes(file), found => PreviewMessage.Scanned({codes: found, id}))
			return Stream.concat(
				Stream.make(PreviewMessage.Read({id, result: Preview.Ready(file)})),
				options.known ? Stream.empty : Stream.fromEffect(codes)
			)
		}),
		Stream.fromEffect,
		Stream.flatten(),
		Stream.catchCause(cause =>
			Stream.make(PreviewMessage.Read({id, result: Preview.Failed({message: readCause(cause, 'Trips')})}))
		)
	)
}

const Model = Schema.Struct({
	codes: Schema.Record(Schema.String, Schema.Array(TicketCode)),
	results: Schema.Record(Schema.String, Preview),
	// The ride that stood open when a code was opened over the page.
	ride: Schema.Option(RideId),
	zoomed: Schema.Option(TicketCode)
})

function resultOf(model: typeof Model.Type, id: DocumentId) {
	return model.results[id] ?? Preview.Loading()
}

// The codes on a ticket: none until it has been read, an empty list when it holds none or never opened.
function codesOf(model: typeof Model.Type, id: DocumentId) {
	return Option.orElse(Option.fromUndefinedOr(model.codes[id]), () =>
		Option.liftPredicate(Array.empty<TicketCode>(), () => Preview.is('Failed')(resultOf(model, id)))
	)
}

// The tickets of the trip on show: their pages, and the codes read off them once each and kept, so a trip looked at again shows its codes at once.
export const TicketPreview = Component.define({
	message: PreviewMessage,
	model: Model,
	name: 'TripsTicketPreview',
	props: Schema.Struct({
		// Whether the board is the server's own now: what failed before is read again once it is.
		current: Schema.Boolean,
		ids: Schema.Array(DocumentId),
		// The tickets read ahead.
		likely: Schema.Array(DocumentId),
		// All there are: codes are kept as long.
		listed: Schema.Array(DocumentId),
		ride: Schema.Option(RideId),
		// Whether the tickets not read yet are to be.
		wanted: Schema.Boolean
	}),
	restore: false
}).make({
	init: () => ({codes: {}, results: {}, ride: Option.none(), zoomed: Option.none()}),
	onPropsChange: () => PreviewMessage.Reset(),
	parts: (p, model) => ({
		close: press(p, PreviewMessage.Zoom({code: Option.none()})),
		codes: (id: DocumentId) => codesOf(model, id),
		result: (id: DocumentId) => resultOf(model, id),
		zoom: pressOn(p, (code: TicketCode) => PreviewMessage.Zoom({code: Option.some(code)})),
		zoomed: model.zoomed
	}),
	subscriptions: $ => [
		...pipe(
			$.props.ids,
			Array.filter(id =>
				Record.has($.model.results, id) ? !Preview.is('Failed')(resultOf($.model, id)) : $.props.wanted
			),
			Array.map(id => {
				// One read ahead without a code may only have failed, so its ride looks again.
				const known = Option.exists(codesOf($.model, id), Array.isReadonlyArrayNonEmpty)
				return Subscription.make(
					`preview:${id}`,
					pipe(readTicket(id, {known}), Stream.concat(Stream.never), Stream.scoped)
				)
			})
		),
		// Once the open ride's own are, one after another, so the phone stays quick. One that cannot be read now is read once its ride is opened.
		Array.every($.props.ids, id => !$.props.wanted || Option.isSome(codesOf($.model, id))) &&
			Subscription.make(
				`likely:${Array.join($.props.likely, ',')}`,
				pipe(
					$.props.likely,
					Array.filter(id => !Record.has($.model.codes, id)),
					Stream.fromIterable,
					Stream.flatMap(id => Stream.scoped(readTicket(id, {known: false}))),
					Stream.filter(PreviewMessage.is('Scanned'))
				)
			)
	],
	update: {
		Read: ($, message) =>
			Array.contains($.props.ids, message.id)
				? $.evolve({results: Record.set($.model.results, message.id, message.result)})
				: $,
		Reset: $ =>
			$.evolve({
				// Nobody's codes outlive the board that listed them, such as after a sign-out.
				codes: Record.filter($.model.codes, (_, id) => Array.contains($.props.listed, id)),
				results: Record.filter(
					$.model.results,
					(result, id) => Array.contains($.props.ids, id) && (!$.props.current || !Preview.is('Failed')(result))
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
