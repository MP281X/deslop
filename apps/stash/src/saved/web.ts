import {Array, Option, String, pipe} from 'effect'

import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import type {ColumnOptions} from '@deslop/components/web/split'
import {breaks, grid, inlineRow, positioned, row, wraps} from '@deslop/components/web/styles'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import type {libraryRow} from '#notes/screen.ts'
import {sourceIcon, thumbnail} from '#notes/web.ts'

function progress(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	if (note.status === 'ready') return undefined
	const pending = Array.contains(screen.waiting, note.id)
	if (note.status === 'organizing' || pending) {
		return h.div
			.class('stash-progress')
			.style({...row, ...positioned, zIndex: '1'})
			.attr('role', 'status')
			.children('Reading…')
	}
	return h.div
		.class('stash-progress')
		.style({...row, ...positioned, zIndex: '1'})
		.attr('role', 'status')
		.children(
			Icon(h, 'exclamationmark.circle', 16),
			note.line,
			screen.canCapture &&
				note.canRetry &&
				screen.retryNote(h.button.attr('type', 'button'), 'click', note.id).children('Retry')
		)
}

function source(h: WebHost, note: ReturnType<typeof libraryRow>) {
	const label = Option.getOrElse(note.author, () => (note.status === 'ready' ? note.line : ''))
	const mark = sourceIcon(h, note)
	return Option.match(note.link, {
		onNone: () =>
			h.span
				.class('stash-source')
				.style({...inlineRow, ...positioned, font: '400 13px/1.35 var(--font-sans)', gap: '4px', zIndex: '1'})
				.children(mark, label),
		onSome: href =>
			h.a
				.class('stash-source')
				.style({...inlineRow, ...positioned, font: '400 13px/1.35 var(--font-sans)', gap: '4px', zIndex: '1'})
				.attrs({
					'aria-label': `Open ${note.title} on ${note.mark.label} ${label}`,
					href,
					rel: 'noreferrer',
					target: '_blank'
				})
				.children(mark, label, Icon(h, 'arrow.up.right', 12))
	})
}

// Two real links: the title opens the saved copy, the byline opens the publisher.
export function entry(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	const href = StashRoute.Article.href({params: {id: note.id}})
	const active = Option.contains(screen.selection.id, `save:${note.id}`)
	return h.article
		.key(note.id)
		.class('stash-entry')
		.style({
			...grid,
			...breaks,
			...positioned,
			alignItems: 'start',
			containIntrinsicBlockSize: 'auto 120px',
			contentVisibility: 'auto'
		})
		.attr('role', 'listitem')
		.children(
			h.div.class('stash-copy').children(
				h.div.class('stash-heading').children(
					source(h, note),
					screen
						.openArticle(
							RowLink(h, Option.some(href))
								.class('stash-title')
								.style({letterSpacing: '-0.02em'})
								.attr('aria-current', active ? 'page' : undefined),
							ROW_OPEN,
							note.id
						)
						.children(note.title)
				),
				progress(h, screen, note),
				String.isNonEmpty(note.description) && note.description !== note.title && h.p.children(note.description)
			),
			Option.isSome(note.picture) && thumbnail(h, screen, note)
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
						.style({...breaks, maxWidth: 'var(--stash-measure)', padding: '24px var(--gutter)'})
						.children(
							found.duplicate &&
								h.div
									.style({
										...row,
										color: colors.ink,
										font: '500 13px/1.3 var(--font-sans)',
										gap: '4px',
										marginBottom: '16px'
									})
									.attr('role', 'status')
									.children(Icon(h, 'checkmark', 15), 'Already saved'),
							source(h, found.note),
							h.h2.children(found.note.title),
							Option.isSome(found.note.picture) && thumbnail(h, screen, found.note),
							progress(h, screen, found.note),
							found.summaryOnly &&
								h.div
									.class('stash-source')
									.style({...inlineRow, ...positioned, font: '400 13px/1.35 var(--font-sans)', gap: '4px', zIndex: '1'})
									.children('Offline · Summary'),
							pipe(
								found.body,
								String.split(/\n{2,}/u),
								Array.filter(String.isNonEmpty),
								Array.map(block => h.p.children(block))
							),
							h.div
								.class('stash-tags')
								.style({...wraps, gap: '8px'})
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
							.style({...grid, border: '0', height: '44px', placeItems: 'center', width: '44px'})
							.attrs({'aria-label': 'Delete save', title: 'Delete save', type: 'button'})
							.disabled(!screen.canCapture || Array.contains(screen.waiting, found.note.id)),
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
