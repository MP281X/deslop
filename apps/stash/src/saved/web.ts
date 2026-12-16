import {Array, Function, Option, Predicate, String} from 'effect'

import {Control} from '@deslop/components/model'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {figureSection, headerActions} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {READING, RETRY, type libraryRow} from '#notes/screen.ts'
import {inlineRuns, markdownBlocks} from '#notes/shared.ts'
import {image, sourceIcon, tagPill, thumbnail} from '#notes/web.ts'

// What a save's row says of it beyond its words: still being read or a read that failed.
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
export function opens(screen: StashScreen, note: Pick<ReturnType<typeof libraryRow>, 'id'>) {
	return {
		href: StashRoute.Article.href({params: {id: note.id}, search: screen.source}),
		open: (link: ReturnType<typeof RowLink<never>>) => screen.openArticle(link, ROW_OPEN, note.id)
	}
}

// A save in the list: its picture or, without one, its source's mark at the same size, so every row starts on one edge; then its title, and who posted it with its state at the line's end, so the title keeps the row's width. A failed read says why under its title.
export function entry(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	return Row.Root(h, {busy: Array.contains(screen.waiting, note.id), key: note.id})
		.class('stash-row')
		.children(
			Row.Content(h, {
				current: Option.contains(screen.selection.id, `save:${note.id}`),
				target: opens(screen, note)
			}).children(
				thumbnail(h, screen, note),
				Row.Labels(h).children(
					Row.Title(h, {text: note.title}),
					note.status === 'failed' && h.span.class('stash-reason').children(note.line),
					// Where the save is from: its source's mark, then the source and who posted it.
					Row.Line(h)
						.class('stash-byline')
						.children(
							sourceIcon(h, note),
							String.isNonEmpty(note.byline) && h.span.children(note.byline),
							state(h, screen, note)
						)
				)
			),
			retry(h, screen, note)
		)
}

function inline(h: WebHost, text: string) {
	return Array.map(inlineRuns(text), (run, index) => {
		if (run.bold) return h.strong.key(`${index}`).children(run.text)
		if (run.code) return h.code.key(`${index}`).children(run.text)
		if (run.italic) return h.em.key(`${index}`).children(run.text)
		return run.text
	})
}

function block(h: WebHost, content: ReturnType<typeof markdownBlocks>[number], index: number) {
	if (content.kind === 'heading') return h.h3.key(`${index}`).children(inline(h, content.text))
	if (content.kind === 'list') {
		return h.ul
			.key(`${index}`)
			.children(...Array.map(content.items, (item, at) => h.li.key(`${at}`).children(inline(h, item))))
	}
	if (content.kind === 'quote') return h.blockquote.key(`${index}`).children(inline(h, content.text))
	if (content.kind === 'code') return h.pre.key(`${index}`).children(h.code.children(content.text))
	return h.p.key(`${index}`).children(inline(h, content.text))
}

// The open save: its picture across the pane, the title and what Stash kept, when it was saved, the post's own words, then its tags. Open leaves for the post; More holds Delete.
export function article(h: WebHost, screen: StashScreen): ColumnOptions<never> {
	return Option.match(screen.article, {
		onNone: () => ({content: Function.constUndefined, read: screen.articleRead, title: ''}),
		onSome: found => {
			const note = found.note
			const body = Array.map(markdownBlocks(found.body), (content, index) => block(h, content, index))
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

								Array.isReadonlyArrayNonEmpty(body) &&
									figureSection(h, 'kept', found.summaryOnly ? 'Offline · Summary' : '', body),
								// Its tags close the post, each a pill that opens the tag's rules and sources.
								Array.isReadonlyArrayNonEmpty(found.tags) &&
									h.nav
										.key('tags')
										.class('stash-pills')
										.attr('aria-label', 'Tags')
										.children(Array.map(found.tags, tag => tagPill(h, screen, tag)))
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
				title: String.isNonEmpty(note.byline) ? note.byline : note.mark.label
			}
		}
	})
}
