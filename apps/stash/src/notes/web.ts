import {Array, Boolean, Function, Number, Option, Order, Result, Schema, Stream, String, pipe} from 'effect'

import {Mount, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import {Html, Markdown} from 'effect/ui/html'

import type {PaneLeaf, ToolbarAction, ToolbarMenuItem} from '@deslop/components/model'
import {hues} from '@deslop/components/styles'
import {ControlButton, Icon, workbenchStyles, webStyle} from '@deslop/components/web'
import {Picture, webComponents} from '@deslop/components/web/components'

import type {Reader, StashScreen} from '#app'

import {isWebLink} from './shared.ts'

import {parseBody} from '#markdown/screen.ts'

const COMPOSE = 'stash-compose'
// The glyph of an action that names none: the destructive one is a cross, the rest redo.
const SYMBOLS = {false: 'arrow.clockwise', true: 'xmark'} as const

export type WebHost = Html.H<never>
export type WebLeaf = PaneLeaf<View.Input<never>>

export const components = webComponents<never>({hue: hues.stash})

const GalleryMessage = UiSchema.TaggedEnum({Scrolled: {index: Schema.Int}, Step: {by: Schema.Int}})

// Follows the pictures' scroll as their index, and scrolls them to where a step asks: a scroll the reader makes is not scrolled again.
const FollowPictures = Mount.makeStream(
	'FollowArticlePictures',
	{args: {steps: Schema.Int, target: Schema.Int}},
	(row: HTMLElement, _args, changes) =>
		pipe(
			Stream.fromEventListener(row, 'scroll', {passive: true}),
			Stream.map(() => Number.round(row.scrollLeft / Number.max(row.clientWidth, 1), 0)),
			Stream.merge(
				pipe(
					changes,
					Stream.drop(1),
					Stream.map(args => {
						row.scrollTo({
							behavior: Boolean.match(matchMedia('(prefers-reduced-motion: reduce)').matches, {
								onFalse: Function.constant('smooth' as const),
								onTrue: Function.constant('auto' as const)
							}),
							left: args.target * row.clientWidth
						})
					}),
					Stream.drain
				)
			)
		)
)

// A note's pictures side by side, each as wide as the reader and snapped to on scroll, with their count and the buttons that step between them; a picture opens at full size in its own tab.
const Gallery = Html.component({
	message: GalleryMessage,
	model: Schema.Struct({index: Schema.Int, steps: Schema.Int, target: Schema.Int}),
	name: 'ArticleGallery',
	props: Schema.Struct({paths: Schema.Array(Schema.String)})
}).make({
	init: () => ({index: 0, steps: 0, target: 0}),
	update: {
		Scrolled: ($, event) => $.evolve({index: event.index}),
		Step: ($, event) =>
			$.evolve({
				steps: $.model.steps + 1,
				target: Number.clamp($.model.index + event.by, {maximum: $.props.paths.length - 1, minimum: 0})
			})
	},
	view: (h, model) => {
		const index = Number.clamp(model.index, {maximum: h.props.paths.length - 1, minimum: 0})
		return h.div.children(
			h.props.paths.length > 1 &&
				h.div.class('design-article-meta').children(
					h.button
						.class('design-icon-control')
						.attrs({'aria-label': 'Previous picture', type: 'button'})
						.disabled(index === 0)
						.on('click', GalleryMessage.Step({by: -1}))
						.children('‹'),
					h.span.attr('aria-live', 'polite').children(`${index + 1} / ${h.props.paths.length}`),
					h.button
						.class('design-icon-control')
						.attrs({'aria-label': 'Next picture', type: 'button'})
						.disabled(index === h.props.paths.length - 1)
						.on('click', GalleryMessage.Step({by: 1}))
						.children('›')
				),
			h.div
				.class('design-article-gallery design-article-clipping')
				.attrs({'aria-label': 'Pictures', role: 'group'})
				.onMount(
					pipe(
						FollowPictures({steps: model.steps, target: model.target}),
						Mount.map(position => GalleryMessage.Scrolled({index: position}))
					)
				)
				.children(
					Array.map(h.props.paths, (path, position) =>
						h.div
							.key(path)
							.attrs({'aria-label': `Picture ${position + 1} of ${h.props.paths.length}`, role: 'group'})
							.children(
								h.a
									.attrs({
										'aria-label': `Open picture ${position + 1} of ${h.props.paths.length}`,
										href: path,
										rel: 'noreferrer',
										target: '_blank'
									})
									.children(
										Picture(h, {key: path, props: {label: `Picture ${position + 1} of ${h.props.paths.length}`, path}})
									)
							)
					)
				)
		)
	}
})

// An open note: the original clipping, source and time, title, takeaway, body and tags.
export function NoteReader(h: WebHost, screen: StashScreen, note: Reader): WebLeaf {
	if (note.denied) return h.p.style(webStyle(workbenchStyles.line)).children('Access denied')
	return h.article.class('design-article-column').children(
		// What can be done with the note, at its top where it can be reached without scrolling: its original link is a link, the rest are buttons.
		!screen.composing &&
			h.div
				.class('design-toolbar')
				.attrs({'aria-label': 'Note actions', role: 'group'})
				.children(
					pipe(
						screen.detailActions,
						Array.flatMap((action: ToolbarAction) => action.menu ?? [action]),
						Array.sort(Order.mapInput(Order.Boolean, (item: ToolbarMenuItem) => String.startsWith(item.id, 'delete:'))),
						Array.map(item => {
							const destructive = String.startsWith(item.id, 'delete:')
							if (item.id === 'open-link' && note.link !== undefined) {
								return h.a
									.key(item.id)
									.class('design-control design-button')
									.attrs({href: note.link, rel: 'noreferrer', target: '_blank'})
									.style(webStyle(workbenchStyles.control))
									.children(Icon(h, 'link', 14), ' ', item.label)
							}
							return screen.choose(
								ControlButton(h, item.disabled, destructive)
									.key(item.id)
									.children(Icon(h, item.symbol ?? SYMBOLS[`${destructive}`], 14), item.label),
								'click',
								() => item.id
							)
						})
					)
				),
		Array.isReadonlyArrayNonEmpty(note.pictures) && Gallery(h, {key: note.id, props: {paths: note.pictures}}),
		h.div.class('design-article-meta').children(h.span.children(note.source, h.time.children(note.saved))),
		h.h1.class('design-detail-title').children(note.title),
		note.status !== undefined &&
			h.p
				.class('design-article-status')
				.attr('role', 'status')
				.children(note.statusFailed && h.span.class('design-article-error-dot'), note.status),
		pipe(
			note.summary,
			Option.liftPredicate(String.isNonEmpty),
			Option.map(text => h.p.class('design-article-summary').children(text)),
			Option.getOrUndefined
		),
		Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(note.body), raw =>
				Result.match(parseBody(raw), {
					onFailure: () => h.p.class('design-article-plaintext').children(raw),
					onSuccess: document =>
						Markdown.view(h, document, {
							views: {
								Heading: (node, _, content) => node.h2.children(content),
								Image: (node, image) => node.span.children(image.alt),
								Link: (node, link, content) => {
									if (!isWebLink(link.url)) return node.span.children(content)
									return node.a.attrs({href: link.url, rel: 'noreferrer', target: '_blank'}).children(content)
								}
							}
						}).class('design-article-prose')
				})
			)
		),
		note.loading &&
			h.div
				.class('design-article-body-skeleton')
				.attrs({'aria-label': 'Loading note', role: 'status'})
				.children(h.div, h.div, h.div, h.div),
		note.retry !== undefined &&
			h.p
				.class('design-article-status')
				.children(
					h.span.class('design-article-error-dot'),
					note.retry,
					components.button(h, {label: 'Retry', press: screen.retry})
				),
		Array.isReadonlyArrayNonEmpty(note.tags) &&
			h.div
				.class('design-article-tags design-reader-tags')
				.attr('aria-label', 'Note tags')
				.children(
					Array.map(note.tags, tag =>
						screen
							.filter(h.button, 'click', tag)
							.key(tag)
							.attrs({'aria-pressed': `${screen.tag === tag}`, type: 'button'})
							.children(tag)
					)
				)
	)
}

// The problem a capture or an action reports, with what can be done about it.
export function NoteReport(h: WebHost, screen: StashScreen) {
	return h.div
		.class('design-article-report')
		.attr('role', 'alert')
		.children(
			h.p.children(screen.report),
			screen.canRetryPaste && components.button(h, {label: 'Retry', press: screen.retryPaste}),
			components.button(h, {label: 'Dismiss', press: screen.dismissProblem})
		)
}

// The sheet that writes a note: the draft in a form, Cancel in the sheet's bar and Save as the form's submit at the bottom edge.
export function ComposeSheet(h: WebHost, screen: StashScreen) {
	return {
		actions: pipe(
			screen.composeActions,
			Array.findFirst(action => action.id === 'compose-save'),
			Option.map(action =>
				components.button(h, {disabled: action.disabled, form: COMPOSE, label: action.label, press: screen.save})
			),
			Option.getOrUndefined
		),
		body: components.form(h, COMPOSE, screen.save, [
			screen
				.draftInput(h.textarea.class('design-field'), 'input')
				.attrs({
					'aria-label': 'Write a note',
					autofocus: '',
					maxlength: '20000',
					placeholder: 'Write a note',
					rows: '8'
				})
				.value(screen.draft)
		]),
		toolbar: {
			actions: Array.filter(screen.composeActions, action => action.id !== 'compose-save'),
			choose: screen.choose
		}
	}
}
