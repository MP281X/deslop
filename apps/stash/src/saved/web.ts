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

import type {TagName} from '#notes/contract.ts'
import {READING, READ_AGAIN, type libraryRow} from '#notes/screen.ts'
import {inlineRuns, markdownBlocks} from '#notes/shared.ts'
import {image, tagPill, thumbnail} from '#notes/web.ts'

// What a save's row says of it beyond its words: still being read or a read that failed.
function state(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	const indicator = Array.contains(screen.waiting, note.id) ? READING : note.indicator
	return Predicate.isNotUndefined(indicator) && Row.State(h, indicator.state, indicator.label).attr('role', 'status')
}

function retry(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	return (
		note.indicator?.state === 'error' &&
		!Array.contains(screen.waiting, note.id) &&
		screen.canCapture &&
		screen
			.retryNote(Row.Action(h).attr('aria-label', `Read ${note.title} again`), 'click', note.id)
			.children(READ_AGAIN)
	)
}

// The save's own page beside the list, opened in place by a plain click.
export function opens(
	screen: StashScreen,
	note: Pick<ReturnType<typeof libraryRow>, 'id'>,
	tag: Option.Option<TagName> = Option.none()
) {
	return {
		href: StashRoute.Article.href({
			params: {id: note.id},
			search: Option.isNone(tag) ? screen.source : {...screen.source, tag}
		}),
		open: (link: ReturnType<typeof RowLink<never>>) =>
			Option.match(tag, {
				onNone: () => screen.openArticle(link, ROW_OPEN, note.id),
				onSome: from => screen.openSource(link, ROW_OPEN, note.id, from)
			})
	}
}

function highlighted(h: WebHost, screen: StashScreen, value: string) {
	return Array.map(screen.matchText(value), (run, index) =>
		run.match ? h.mark.key(`${index}`).class('stash-match').children(run.text) : run.text
	)
}

export function matchTitle(h: WebHost, screen: StashScreen, value: string) {
	return h.span
		.class('design-row-title')
		.attr('title', value)
		.children(highlighted(h, screen, value))
}

// A save in the list: its picture or, without one, its source's mark at the same size, so every row starts on one edge; then its title, and who posted it with its state at the line's end, so the title keeps the row's width. The open save explains a failed read.
export function entry(
	h: WebHost,
	screen: StashScreen,
	note: ReturnType<typeof libraryRow>,
	tag: Option.Option<TagName> = Option.none()
) {
	const result = Option.isNone(tag) && Option.isSome(screen.home.results)
	const label = String.isNonEmpty(note.byline) ? note.byline : note.mark.label
	const current = Option.exists(screen.article, shown => shown.note.id === note.id)
	const inReader = current && screen.articleOpen
	return Row.Root(h, {busy: Array.contains(screen.waiting, note.id), key: note.id})
		.class('stash-row')
		.attr('data-result', result ? '' : undefined)
		.children(
			Row.Content(h, {current, target: opens(screen, note, tag)}).children(
				thumbnail(h, screen, note),
				Row.Labels(h).children(
					result ? matchTitle(h, screen, note.title) : Row.Title(h, {text: note.title}),
					!inReader && note.status === 'failed' && Row.Line(h, {wrap: true}).children(note.line),

					Row.Line(h)
						.class('stash-byline')
						.children(
							h.span.children(result ? highlighted(h, screen, `${label} · ${note.day}`) : label),
							!inReader && (Predicate.isNotUndefined(note.indicator) || Array.contains(screen.waiting, note.id))
								? state(h, screen, note)
								: undefined
						)
				)
			),
			!inReader && retry(h, screen, note)
		)
}

function inline(h: WebHost, screen: StashScreen, text: string, note: ReturnType<typeof libraryRow>) {
	return Array.map(inlineRuns(text, note), (run, index) => {
		const picture = Option.getOrUndefined(run.image)
		if (Predicate.isNotUndefined(picture)) {
			if (screen.pictureUnavailable(picture.src)) return h.span.key(`${index}`).children(picture.alt)
			return screen.pictureFailed(
				h.img
					.key(`${index}`)
					.class('stash-picture')
					.attrs({...picture, decoding: 'async', loading: 'lazy', referrerpolicy: 'no-referrer'}),
				'error',
				picture.src
			)
		}
		const href = Option.getOrUndefined(run.href)
		if (Predicate.isNotUndefined(href)) {
			return h.a.key(`${index}`).attrs({href, rel: 'noopener noreferrer', target: '_blank'}).children(run.text)
		}
		if (run.bold) return h.strong.key(`${index}`).children(run.text)
		if (run.code) return h.code.key(`${index}`).children(run.text)
		if (run.italic) return h.em.key(`${index}`).children(run.text)
		return run.text
	})
}

function block(
	h: WebHost,
	screen: StashScreen,
	note: ReturnType<typeof libraryRow>,
	content: ReturnType<typeof markdownBlocks>[number],
	index: number
) {
	if (content.kind === 'rule') return h.hr.key(`${index}`)
	if (content.kind === 'heading') {
		return (content.level <= 2 ? h.h3 : h.h4).key(`${index}`).children(inline(h, screen, content.text, note))
	}
	if (content.kind === 'list' || content.kind === 'ordered') {
		return (content.kind === 'ordered' ? h.ol : h.ul)
			.key(`${index}`)
			.children(...Array.map(content.items, (item, at) => h.li.key(`${at}`).children(inline(h, screen, item, note))))
	}
	if (content.kind === 'quote') return h.blockquote.key(`${index}`).children(inline(h, screen, content.text, note))
	if (content.kind === 'code') return h.pre.key(`${index}`).children(h.code.children(content.text))
	return h.p.key(`${index}`).children(inline(h, screen, content.text, note))
}

// The open save: its picture across the pane, the title and what Stash kept, when it was saved, the post's own words, then its tags. Open leaves for the post; More holds Delete.
export function article(h: WebHost, screen: StashScreen): ColumnOptions<never> {
	return Option.match(screen.article, {
		onNone: () => ({content: Function.constUndefined, read: screen.articleRead, title: ''}),
		onSome: found => {
			const note = found.note
			const body = Array.map(markdownBlocks(found.body, {owner: note}), (content, index) =>
				block(h, screen, note, content, index)
			)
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
							image(h, screen, note, note.title)?.class('stash-cover'),
							h.div.class('stash-story').children(
								h.p
									.class('stash-source')
									.children(
										String.isNonEmpty(note.byline) ? `${note.mark.label} · ${note.byline}` : note.mark.label,
										h.time.children(found.saved)
									),
								h.h2.children(note.title),
								String.isNonEmpty(note.description) && h.p.class('stash-standfirst').children(note.description),
								Predicate.isNotUndefined(note.indicator) &&
									h.p
										.class('stash-problem')
										.attr('role', 'status')
										.children(
											shownState,
											note.status === 'failed' ? note.line : note.status === 'ready' && 'Saved copy',
											retry(h, screen, note)
										),

								(found.summaryOnly || Array.isReadonlyArrayNonEmpty(body)) &&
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
									primary: false,
									symbol: Option.some('eye'),
									webLabel: Option.none()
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
				read: screen.articleRead,
				title: ''
			}
		}
	})
}
