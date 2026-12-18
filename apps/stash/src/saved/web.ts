import {Array, Function, Option, Predicate, String, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {NOT_FOUND, countFormat, countOf} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Button, IconButton, Toolbar} from '@deslop/components/web/controls'
import {
	Block,
	BlockLabel,
	ExternalLink,
	Prose,
	ProseCode,
	ProseItem,
	ProseList,
	ProseRule,
	ProseStyled,
	ProseText
} from '@deslop/components/web/detail'
import {Empty, Notice} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Mark, Picture} from '@deslop/components/web/status'
import {Cell, Matched, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {Target} from '@deslop/components/web/table'

import type {StashScreen} from '#app'
import {StashRoute, queryParam} from '#reads'

import {OFFLINE_SUMMARY} from './screen.ts'

import type {TagName} from '#notes/contract.ts'
import {
	NOTE,
	NOTES,
	NOTE_GONE,
	NOTE_WORDS,
	READING,
	READ_AGAIN,
	SAVED_COPY,
	TAGS,
	filterBy,
	openOn
} from '#notes/screen.ts'
import type {libraryRow} from '#notes/screen.ts'
import {inlineRuns, markdownBlocks} from '#notes/shared.ts'
import {COLUMNS, TRACKS, image, noteMark, sourceLogo, tagHref} from '#notes/web.ts'

// What a note says of itself beyond its words: still being read or a read that failed.
function indicatorOf(screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	return Array.contains(screen.waiting, note.id) ? READING : note.indicator
}

// Read again sits where the failure shows; while the scheduler owns the next attempt, or a write runs, there is none.
function canRetry(screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	return note.indicator?.state === 'error' && !Array.contains(screen.waiting, note.id) && screen.canCapture
}

// The note's own page beside the list, opened in place by a plain click.
export function opens(screen: StashScreen, note: Pick<ReturnType<typeof libraryRow>, 'id'>) {
	return {
		href: StashRoute.Article.href({params: {id: note.id}, search: {q: queryParam(screen.searchText)}}),
		open: link => screen.openArticle(link, ROW_OPEN, note.id)
	} satisfies Target<never>
}

// A note's row: its picture or source, its title opening it beside the list, its line with its state word first, and when it was saved; in what needs a look, Read again in that place. An MCP view passes the row alone and draws it read-only, its source as its mark.
export function entry(
	h: WebHost,
	note: ReturnType<typeof libraryRow>,
	options: {readonly look?: boolean; readonly screen?: StashScreen} = {}
) {
	if (Predicate.isUndefined(options.screen)) {
		return TableRow(h, {key: note.id}).children(
			Cell(h, COLUMNS.name, {name: true}).children(
				sourceLogo(h, note),
				Text(h, {text: note.title}),
				Meta(h, note.line)
			),
			Cell(h, COLUMNS.figure).children(Text(h, {text: note.figure}))
		)
	}
	// A search's results mark what it found in each note's title and line.
	const found = Option.isSome(options.screen.home.results)
	return TableRow(h, {busy: Array.contains(options.screen.waiting, note.id), key: note.id}).children(
		Cell(h, COLUMNS.name, {name: true}).children(
			noteMark(h, options.screen, note),
			RowTarget(h, opens(options.screen, note), {
				current: Option.exists(options.screen.article, shown => shown.note.id === note.id),
				label: note.title
			}).children(found ? Matched(h, options.screen.matchText(note.title)) : note.title),
			Meta(
				h,
				note.line,
				Option.liftPredicate(options.screen.matchText(note.line), () => found)
			)
		),
		Cell(h, COLUMNS.figure).children(
			options.look === true && canRetry(options.screen, note)
				? options.screen.retryNote(
						IconButton(h, {label: NOTE_WORDS.readAgain(note.title), symbol: 'arrow.clockwise'}),
						'click',
						note.id
					)
				: Text(h, {text: note.figure})
		)
	)
}

// Notes, newest first, in one table; some of more say how many of how many.
export function notesTable(
	h: WebHost,
	notes: readonly ReturnType<typeof libraryRow>[],
	options: {readonly key?: string; readonly screen?: StashScreen; readonly total?: number}
) {
	const rows = Array.map(notes, note =>
		entry(h, note, {...(Predicate.isNotUndefined(options.screen) && {screen: options.screen})})
	)
	const total = options.total ?? notes.length
	return Table(h, {
		columns: TRACKS,
		headless: true,
		key: options.key ?? 'notes',
		label: NOTES,
		...(total > notes.length
			? {
					groups: [
						TableGroup(h, {
							key: 'notes',
							rows,
							title: NOTES,
							trailing: `${countFormat.format(notes.length)} of ${countOf(total, 'note', 'notes')}`
						})
					]
				}
			: {rows})
	})
}

function inline(h: WebHost, screen: StashScreen, text: string, note: ReturnType<typeof libraryRow>) {
	return Array.map(inlineRuns(text, note), (run, index) => {
		const picture = Option.getOrUndefined(run.image)
		if (Predicate.isNotUndefined(picture)) {
			if (screen.pictureUnavailable(picture.src)) return picture.alt
			return screen.pictureFailed(Picture(h, picture.src, {alt: picture.alt}).key(`${index}`), 'error', picture.src)
		}
		const href = Option.getOrUndefined(run.href)
		if (Predicate.isNotUndefined(href)) return ExternalLink(h, {href}).key(`${index}`).children(run.text)
		if (run.bold) return ProseStyled(h, 'bold').key(`${index}`).children(run.text)
		if (run.code) return ProseStyled(h, 'code').key(`${index}`).children(run.text)
		if (run.italic) return ProseStyled(h, 'italic').key(`${index}`).children(run.text)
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
	if (content.kind === 'rule') return ProseRule(h).key(`${index}`)
	if (content.kind === 'heading') {
		return ProseText(h, content.level <= 2 ? 'heading' : 'subheading')
			.key(`${index}`)
			.children(inline(h, screen, content.text, note))
	}
	if (content.kind === 'list' || content.kind === 'ordered') {
		return ProseList(h, content.kind)
			.key(`${index}`)
			.children(
				...Array.map(content.items, (item, at) =>
					ProseItem(h)
						.key(`${at}`)
						.children(inline(h, screen, item, note))
				)
			)
	}
	if (content.kind === 'quote') {
		return ProseText(h, 'quote')
			.key(`${index}`)
			.children(inline(h, screen, content.text, note))
	}
	if (content.kind === 'code') return ProseCode(h, content.text).key(`${index}`)
	return ProseText(h, 'paragraph')
		.key(`${index}`)
		.children(inline(h, screen, content.text, note))
}

// Why the open note needs a look, with Read again where it can help: a failed read, one still running, or an update of a kept copy.
function problem(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	const indicator = indicatorOf(screen, note)
	if (Predicate.isUndefined(indicator)) return false
	const kept = note.status === 'ready' ? `${indicator.label} · ${SAVED_COPY}` : indicator.label
	return Notice(h, {
		action:
			canRetry(screen, note) &&
			screen
				.retryNote(Button(h), 'click', note.id)
				.attr('aria-label', NOTE_WORDS.readAgain(note.title))
				.children(READ_AGAIN),
		text: note.status === 'failed' && !Array.contains(screen.waiting, note.id) ? note.line : kept,
		tone: indicator.state === 'error' ? 'error' : undefined
	}).key('problem')
}

// The open note's tags, each a row that filters the notes by it.
function tagRows(h: WebHost, screen: StashScreen, tags: readonly TagName[]) {
	return (
		Array.isReadonlyArrayNonEmpty(tags) &&
		Block(h, {flush: true, key: 'tags', label: TAGS}).children(
			BlockLabel(h, {count: tags.length, label: TAGS}),
			Table(h, {
				columns: [COLUMNS.name],
				headless: true,
				key: 'tags',
				label: TAGS,
				rows: Array.map(tags, tag =>
					TableRow(h, {key: tag}).children(
						Cell(h, COLUMNS.name, {name: true}).children(
							Mark(h, {symbol: 'tag'}),
							RowTarget(
								h,
								{href: tagHref(screen, tag), open: link => screen.applyTag(link, ROW_OPEN, tag)},
								{label: filterBy(tag)}
							).children(`#${tag}`)
						)
					)
				)
			})
		)
	)
}

// The open note: where it is from and when it was saved under it, Open and Delete at the bar's end, the same place as on the iPhone; then why it needs a look, its picture, its gist and its full text in one scroll, and its tags.
export function article(h: WebHost, screen: StashScreen): PaneOptions<never> {
	return Option.match(screen.article, {
		// A note that is gone says so; one a search leaves out leaves no detail, as the list says.
		onNone: () => ({
			content: screen.articleMissing
				? () => Empty(h, {cause: NOTE_GONE, symbol: STATE_SYMBOLS.missing, title: NOT_FOUND})
				: Function.constUndefined,
			read: screen.articleRead,
			title: NOTE
		}),
		onSome: found => {
			const note = found.note
			const body = Array.map(markdownBlocks(found.body, {owner: note}), (content, index) =>
				block(h, screen, note, content, index)
			)
			return {
				content: () => [
					problem(h, screen, note),
					Block(h, {key: `story:${note.id}`}).children(
						Prose(h).children(
							ProseText(h, 'title').key('title').children(note.title),
							image(h, screen, note, note.title),
							String.isNonEmpty(found.gist) && ProseText(h, 'paragraph').key('gist').children(found.gist),
							String.isNonEmpty(found.gist) && Array.isReadonlyArrayNonEmpty(body) && ProseRule(h).key('gist-rule'),
							body
						),
						// Under the gist, as on the iPhone: it lands once the text is known not to come, so nothing above it moves.
						found.summaryOnly && BlockLabel(h, {label: OFFLINE_SUMMARY})
					),
					tagRows(h, screen, found.tags)
				],
				controls: Toolbar(h, {
					actions: [
						...Option.toArray(
							Option.map(note.link, href =>
								Control.cases.Link.make({
									href,
									id: 'open',
									label: openOn(note.mark.label),
									primary: false,
									symbol: Option.some('arrow.up.right'),
									webLabel: Option.none()
								})
							)
						),
						deleteItem(`ask:${note.id}`, {disabled: !screen.canCapture || Array.contains(screen.waiting, note.id)})
					],
					choose: screen.rowChoice
				}),
				lead: noteMark(h, screen, note),
				read: screen.articleRead,
				subtitle: pipe(
					[note.mark.label, note.byline, found.saved],
					Array.filter(String.isNonEmpty),
					Array.dedupe,
					Array.join(' · ')
				),
				// The pane is titled as it is from its first frame, whatever note it shows; the note's own title leads its text, whole.
				title: NOTE
			}
		}
	})
}
