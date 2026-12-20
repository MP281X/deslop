import {Effect, Equal, Option, Schema, Stream} from 'effect'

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
	Ready: {pages: Schema.Array(Schema.String), uri: Schema.String, zoomed: Schema.Boolean}
})

export type PreviewMessage = typeof PreviewMessage.Type
export const PreviewMessage = UiSchema.TaggedEnum({
	Connected: {},
	Read: {id: DocumentId, result: Preview},
	Reset: {},
	Zoom: {}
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
		onSuccess: result => Preview.Ready({...result, zoomed: false})
	}),
	(effect, id) => Effect.map(effect, result => PreviewMessage.Read({id, result})),
	Stream.fromEffect,
	Stream.concat(Stream.never),
	Stream.scoped
)

export const TicketPreview = Component.define({
	message: PreviewMessage,
	model: Preview,
	name: 'TripsTicketPreview',
	props: Schema.Struct({chosen: Schema.Boolean, id: Schema.Option(DocumentId), local: Schema.Boolean}),
	restore: false
}).make({
	init: () => Preview.Loading(),
	onPropsChange: (props, previous) => {
		if (!Equal.equals(props.id, previous.id)) return PreviewMessage.Reset()
		// Reconnecting, or opening the ticket shown under the journey after it failed, reads it again.
		if ((previous.local && !props.local) || (props.chosen && !previous.chosen)) return PreviewMessage.Connected()
		return undefined
	},
	parts: (p, model) => ({result: model, zoom: p.part((el, event: string) => el.on(event, PreviewMessage.Zoom()))}),
	subscriptions: $ => [
		!Preview.is('Failed')($.model) &&
			Option.getOrUndefined(Option.map($.props.id, id => Subscription.make('preview', id, preview)))
	],
	update: {
		Connected: $ => (Preview.is('Failed')($.model) ? $.set(Preview.Loading()) : $),
		Read: ($, message) => (Option.contains($.props.id, message.id) ? $.set(message.result) : $),
		Reset: $ => $.set(Preview.Loading()),
		Zoom: $ => (Preview.is('Ready')($.model) ? $.set(Preview.Ready({...$.model, zoomed: !$.model.zoomed})) : $)
	}
})
