import {Array, Effect, Number, Option, Result, Schema, String, pipe} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import {Html, Markdown} from 'effect/ui/html'

import type {PaneLeaf} from '@deslop/components/model'
import {hues} from '@deslop/components/styles'
import {ControlButton, workbenchStyles, webStyle} from '@deslop/components/web'
import {Picture, webComponents} from '@deslop/components/web/components'

import type {Reader, StashScreen} from '#app'

import {isWebLink} from './shared.ts'

import {parseBody} from '#markdown/screen.ts'

export type WebHost = Html.H<never>
export type WebLeaf = PaneLeaf<View.Input<never>>

export const components = webComponents<never>({hue: hues.stash})

// The draft takes focus when the sheet opens; New note, whose button the list drew again while the sheet was open, takes it back when the sheet closes.
const FocusDraft = Mount.make('FocusStashDraft', {}, (editor: HTMLTextAreaElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				editor.focus({preventScroll: true})
				return editor.ownerDocument
			}),
			() => Effect.never,
			page =>
				Effect.andThen(
					Effect.sleep('16 millis'),
					Effect.sync(() => {
						if (page.activeElement === page.body) {
							page.querySelector<HTMLElement>('button[aria-label="New note"]')?.focus({preventScroll: true})
						}
					})
				)
		),
		Component.noop
	)
)

const GalleryMessage = UiSchema.TaggedEnum({Next: {}, Previous: {}})

// A note's pictures, one at a time with their count and arrows; the picture opens at full size in its own tab.
const Gallery = Html.component({
	message: GalleryMessage,
	model: Schema.Struct({index: Schema.Int}),
	name: 'ArticleGallery',
	props: Schema.Struct({paths: Schema.Array(Schema.String)})
}).make({
	init: () => ({index: 0}),
	update: {
		Next: $ => $.evolve({index: Number.min($.model.index + 1, $.props.paths.length - 1)}),
		Previous: $ => $.evolve({index: Number.max($.model.index - 1, 0)})
	},
	view: (h, model) => {
		const index = Number.min(model.index, h.props.paths.length - 1)
		const path = h.props.paths[index]
		const label = `Picture ${index + 1} of ${h.props.paths.length}`
		return h.div.children(
			h.props.paths.length > 1 &&
				h.div.class('design-article-meta').children(
					ControlButton(h, index === 0)
						.attr('aria-label', 'Previous picture')
						.on('click', GalleryMessage.Previous())
						.children('‹'),
					h.span.children(`${index + 1} / ${h.props.paths.length}`),
					ControlButton(h, index === h.props.paths.length - 1)
						.attr('aria-label', 'Next picture')
						.on('click', GalleryMessage.Next())
						.children('›')
				),
			path !== undefined &&
				h.a
					.attrs({'aria-label': `Open ${label}`, href: path, rel: 'noreferrer', target: '_blank'})
					.children(
						h.div
							.class('design-article-gallery design-article-clipping')
							.children(h.div.children(Picture(h, {key: path, props: {label, path}})))
					)
		)
	}
})

// An open note: the original clipping, source and time, title, takeaway, body and tags.
export function NoteReader(h: WebHost, screen: StashScreen, note: Reader): WebLeaf {
	if (note.denied) return h.p.style(webStyle(workbenchStyles.line)).children('Access denied')
	return h.article.class('design-article-column').children(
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

// The sheet that writes a note.
export function ComposeSheet(h: WebHost, screen: StashScreen) {
	return {
		body: screen
			.draftInput(h.textarea.class('design-field'), 'input')
			.attrs({'aria-label': 'Write a note', maxlength: '20000', placeholder: 'Write a note', rows: '8'})
			.onMount(FocusDraft({}))
			.value(screen.draft),
		toolbar: {actions: screen.composeActions, choose: screen.choose}
	}
}
