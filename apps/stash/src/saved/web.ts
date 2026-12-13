import {Array, Option, String, pipe} from 'effect'

import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import type {libraryRow} from '#notes/screen.ts'

function progress(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	if (note.status === 'ready') return undefined
	const pending = Array.contains(screen.waiting, note.id)
	if (note.status === 'organizing' || pending) {
		return h.div.class('stash-progress').attr('role', 'status').children('Reading…')
	}
	return h.div
		.class('stash-progress')
		.attr('role', 'status')
		.children(
			Icon(h, 'exclamationmark.circle', 16),
			note.line,
			note.canRetry && screen.retryNote(h.button.attr('type', 'button'), 'click', note.id).children('Retry')
		)
}

function source(h: WebHost, note: ReturnType<typeof libraryRow>) {
	const label = Option.orElse(note.author, () => note.host)
	return Option.match(note.link, {
		onNone: () => Option.getOrUndefined(Option.map(label, text => h.span.class('stash-source').children(text))),
		onSome: href =>
			h.a
				.class('stash-source')
				.attrs({href, rel: 'noreferrer', target: '_blank'})
				.children(
					Option.getOrElse(label, () => href),
					h.span.attr('aria-hidden', 'true').children(' ↗')
				)
	})
}

function image(h: WebHost, note: ReturnType<typeof libraryRow>, alt = '') {
	return Option.getOrUndefined(
		Option.map(note.picture, src =>
			h.img.class('stash-image').attrs({alt, decoding: 'async', loading: 'lazy', referrerpolicy: 'no-referrer', src})
		)
	)
}

// Two real links: the title opens the saved copy, the byline opens the publisher.
export function entry(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	const href = StashRoute.Article.href({params: {id: note.id}})
	const active = Option.contains(screen.selection.id, `save:${note.id}`)
	return h.article
		.key(note.id)
		.class('stash-entry')
		.attr('role', 'listitem')
		.children(
			h.div.class('stash-copy').children(
				h.div.class('stash-heading').children(
					source(h, note),
					screen
						.openArticle(
							RowLink(h, Option.some(href))
								.class('stash-title')
								.attr('aria-current', active ? 'page' : undefined),
							ROW_OPEN,
							note.id
						)
						.children(note.title)
				),
				progress(h, screen, note),
				String.isNonEmpty(note.description) && note.description !== note.title && h.p.children(note.description)
			),
			image(h, note)
		)
}

export function article(h: WebHost, screen: StashScreen): ColumnOptions<never> {
	return {
		content: () =>
			Option.getOrUndefined(
				Option.map(screen.article, found =>
					h.article
						.key(found.note.id)
						.class('stash-reader')
						.children(
							found.duplicate &&
								h.div
									.class('stash-kept')
									.attr('role', 'status')
									.children(Icon(h, 'checkmark', 15), 'Already saved'),
							source(h, found.note),
							h.h2.children(found.note.title),
							image(h, found.note, found.note.title),
							progress(h, screen, found.note),
							found.summaryOnly && h.div.class('stash-source').children('Offline · Summary'),
							pipe(
								found.body,
								String.split(/\n{2,}/u),
								Array.filter(String.isNonEmpty),
								Array.map(block => h.p.children(block))
							),
							h.div
								.class('stash-tags')
								.children(
									Array.map(found.tags, tag =>
										screen
											.openTag(
												RowLink(
													h,
													Option.some(
														StashRoute.Tag.href({params: {tag}, search: {range: Option.some(screen.home.range)}})
													)
												),
												ROW_OPEN,
												tag
											)
											.children(`#${tag}`)
									)
								)
						)
				)
			),
		controls: Option.getOrUndefined(
			Option.map(screen.article, found =>
				screen
					.askDelete(
						h.button
							.class('stash-remove')
							.attrs({'aria-label': 'Delete save', title: 'Delete save', type: 'button'})
							.disabled(Array.contains(screen.waiting, found.note.id)),
						'click',
						found.note.id
					)
					.children(Icon(h, 'trash', 18))
			)
		),
		read: screen.articleRead,
		title: ''
	}
}
