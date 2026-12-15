import {Array, Function, Option, Predicate, String, pipe} from 'effect'

import {Control} from '@deslop/components/model'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {facts, figureSection, headerActions} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {READING, RETRY, type libraryRow} from '#notes/screen.ts'
import {image, sourceIcon, thumbnail} from '#notes/web.ts'

// What a save's row says of it beyond its words: still being read, a read that failed, or saved in the last day.
function state(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	const indicator = Array.contains(screen.waiting, note.id) ? READING : note.indicator
	return Predicate.isNotUndefined(indicator) && Row.State(h, indicator.state, indicator.label).attr('role', 'status')
}

function retry(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	return (
		note.status === 'failed' &&
		!Array.contains(screen.waiting, note.id) &&
		screen.canCapture &&
		screen.retryNote(Row.Action(h), 'click', note.id).children(RETRY)
	)
}

// The save's own page beside the list, opened in place by a plain click.
function opens(screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	return {
		href: StashRoute.Article.href({params: {id: note.id}}),
		open: (link: ReturnType<typeof RowLink<never>>) => screen.openArticle(link, ROW_OPEN, note.id)
	}
}

function current(screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	return Option.contains(screen.selection.id, `save:${note.id}`)
}

// A save in the list: its picture or, without one, its source's mark at the same size, so every row starts on one edge; then its title, what Stash kept of it, and where it is from with its state at the line's end, so the title keeps the row's width.
export function entry(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	return Row.Root(h, {busy: Array.contains(screen.waiting, note.id), key: note.id})
		.class('stash-row')
		.children(
			Row.Content(h, {current: current(screen, note), target: opens(screen, note)}).children(
				thumbnail(h, screen, note),
				Row.Labels(h).children(
					Row.Title(h, {text: note.title}),
					// A failed read says why in place of what Stash kept.
					note.status === 'failed'
						? h.span.class('stash-reason').children(note.line)
						: String.isNonEmpty(note.description) &&
								note.description !== note.title &&
								h.span.class('stash-summary').children(note.description),
					// Where the save is from: its source's mark, then the source and who posted it.
					Row.Line(h)
						.class('stash-byline')
						.children(
							Option.isSome(screen.picture(note)) && sourceIcon(h, note),
							h.span.children(note.byline),
							state(h, screen, note)
						)
				)
			),
			retry(h, screen, note)
		)
}

// The same collection as pictures: each save a cell, its picture or source mark over a title that wraps whole, then the day and where it is from.
export function cell(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	const link = opens(screen, note)
	return h.div
		.key(note.id)
		.class('stash-cell')
		.attr('role', 'listitem')
		.children(
			link
				.open(RowLink(h, Option.some(link.href)))
				.attrs({
					'aria-busy': Array.contains(screen.waiting, note.id) ? 'true' : undefined,
					'aria-current': current(screen, note) ? 'true' : undefined
				})
				.children(
					thumbnail(h, screen, note),
					h.span.class('stash-cell-title').children(note.title),
					Row.Line(h).children(`${note.day} · ${note.byline}`),
					state(h, screen, note),
					note.status === 'failed' && h.span.class('stash-reason').children(note.line)
				),
			retry(h, screen, note)
		)
}

// The open save: its picture across the pane, the title and what Stash kept, when it was saved and its tags, then the post's own words. Open leaves for the post; More holds Delete.
export function article(h: WebHost, screen: StashScreen): ColumnOptions<never> {
	return Option.match(screen.article, {
		onNone: () => ({content: Function.constUndefined, read: screen.articleRead, title: ''}),
		onSome: found => {
			const note = found.note
			const paragraphs = pipe(
				found.body,
				String.split(/\n{2,}/u),
				Array.map(String.trim),
				Array.filter(block => String.isNonEmpty(block) && block !== note.description)
			)
			// Tags read as one line, a quiet dot between each.
			const tags = Array.flatMap(found.tags, (tag, index) => [
				index > 0 && h.span.key(`${tag}:dot`).class('stash-dot').attr('aria-hidden', 'true').children('·'),
				screen
					.openTag(
						RowLink(
							h,
							Option.some(StashRoute.Tag.href({params: {tag}, search: {range: Option.some(screen.home.range)}}))
						)
							.key(tag)
							.class('stash-tag'),
						ROW_OPEN,
						tag
					)
					.children(tag)
			])
			const waiting = Array.contains(screen.waiting, note.id)
			const shownState = state(h, screen, note)
			return {
				content: () =>
					h.article
						.key(note.id)
						.class('stash-reader')
						.children(
							found.duplicate &&
								h.p
									.class('stash-notice')
									.attr('role', 'status')
									.children(Row.State(h, 'new', 'Already saved')),
							image(h, screen, note)?.class('stash-cover'),
							h.div.class('stash-story').children(
								h.h2.children(note.title),
								String.isNonEmpty(note.description) && h.p.class('stash-standfirst').children(note.description),
								note.status !== 'ready' &&
									h.p
										.class('stash-standfirst')
										.children(shownState, note.status === 'failed' && note.line, retry(h, screen, note)),
								facts(h, 'facts', [
									{label: 'Saved', symbol: 'clock', value: note.saved},
									...(Array.isReadonlyArrayNonEmpty(found.tags)
										? [{label: 'Tags', symbol: 'list.bullet' as const, value: tags}]
										: [])
								]),
								Array.isReadonlyArrayNonEmpty(paragraphs) &&
									figureSection(
										h,
										'kept',
										found.summaryOnly ? 'Offline · Summary' : 'Description',
										Array.map(paragraphs, (block, index) => h.p.key(`${index}`).children(block))
									)
							)
						),
				controls: headerActions(h, {
					actions: [
						...Option.toArray(
							Option.map(note.link, href =>
								Control.cases.Link.make({
									href,
									id: 'open',
									label: `Open on ${note.mark.label}`,
									primary: true,
									symbol: Option.some('arrow.up.right'),
									webLabel: Option.some('Open')
								})
							)
						),
						Control.cases.Menu.make({
							disabled: !screen.canCapture || waiting,
							id: 'save-more',
							items: [
								Control.cases.Command.make({
									destructive: true,
									id: `ask:${note.id}`,
									label: 'Delete',
									symbol: Option.some('trash')
								})
							],
							label: 'More',
							symbol: Option.some('ellipsis')
						})
					],
					choose: screen.rowChoice
				}),
				lead: sourceIcon(h, note),
				read: screen.articleRead,
				title: note.byline
			}
		}
	})
}
