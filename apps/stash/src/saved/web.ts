import {Array, Function, Option, Predicate, String, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {NOT_FOUND, countFormat, countOf} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Article, ArticleHead, TagLink} from '@deslop/components/web/article'
import {Button, IconButton, Toolbar} from '@deslop/components/web/controls'
import {
	BlockLabel,
	ExternalLink,
	Prose,
	ProseCode,
	ProseItem,
	ProseList,
	ProseStyled,
	ProseText
} from '@deslop/components/web/detail'
import {Empty, Notice} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Picture} from '@deslop/components/web/status'
import {Cell, Matched, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {Target} from '@deslop/components/web/table'

import type {StashScreen} from '#app'
import {StashRoute, queryParam} from '#reads'

import {OFFLINE_SUMMARY} from './screen.ts'

import type {TagName} from '#notes/contract.ts'
import {NOTES, NOTE_GONE, NOTE_WORDS, READ_AGAIN, filterBy, lineOf, openOn} from '#notes/screen.ts'
import type {libraryRow} from '#notes/screen.ts'
import {inlineRuns, markdownBlocks} from '#notes/shared.ts'
import {COLUMNS, TRACKS, cover, filterHref, pictureBox, sourceLogo, thumbnail} from '#notes/web.ts'

// Read again sits where a failed read shows. While the scheduler owns the next attempt, a write runs or the read it started, it stays in its place, disabled, so nothing beside it moves.
function retryOf(screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	const rereading = Array.contains(screen.rereading, note.id)
	return {
		disabled: rereading || Array.contains(screen.waiting, note.id) || note.indicator?.state !== 'error',
		shown: screen.canCapture && (note.indicator?.state === 'error' || rereading || note.status === 'failed')
	}
}

// The note's own page beside the list, opened in place by a plain click.
export function opens(screen: StashScreen, note: Pick<ReturnType<typeof libraryRow>, 'id'>) {
	return {
		href: StashRoute.Article.href({
			params: {id: note.id},
			search: {q: queryParam(screen.searchText), tag: screen.home.rail.chosen}
		}),
		open: link => screen.openArticle(link, ROW_OPEN, note.id)
	} satisfies Target<never>
}

// A note's row as a digest sets it: the new mark in the gutter while it is from the last day, its source's logo, its headline opening it beside the list, where it is from with its state word first, its picture at one square size, and when it was saved at the end; in what needs a look, Read again in that place. An MCP view passes the row alone and draws it read-only, without its picture.
export function entry(
	h: WebHost,
	note: ReturnType<typeof libraryRow>,
	options: {readonly look?: boolean; readonly screen?: StashScreen} = {}
) {
	if (Predicate.isUndefined(options.screen)) {
		return TableRow(h, {fresh: note.fresh, key: note.id}).children(
			Cell(h, COLUMNS.name, {name: true}).children(
				sourceLogo(h, note),
				Text(h, {text: note.title}),
				Meta(h, note.line)
			),
			Cell(h, COLUMNS.picture),
			Cell(h, COLUMNS.figure).children(Text(h, {text: note.figure}))
		)
	}
	// A search's results mark what it found in each note's title and line.
	const found = Option.isSome(options.screen.home.results)
	const retry = retryOf(options.screen, note)
	return TableRow(h, {busy: Array.contains(options.screen.waiting, note.id), fresh: note.fresh, key: note.id}).children(
		Cell(h, COLUMNS.name, {name: true}).children(
			sourceLogo(h, note),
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
		Cell(h, COLUMNS.picture).children(thumbnail(h, options.screen, note)),
		Cell(h, COLUMNS.figure).children(
			options.look === true && retry.shown
				? options.screen.retryNote(
						IconButton(h, {
							disabled: retry.disabled,
							label: NOTE_WORDS.readAgain(note.title),
							symbol: 'arrow.clockwise'
						}),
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
			// A picture whose shape the article names keeps its box from the first frame.
			const size = Option.getOrUndefined(Option.map(picture.size, pictureBox))
			return screen.pictureFailed(
				Picture(h, picture.src, {alt: picture.alt, size}).key(`${index}`),
				'error',
				picture.src
			)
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
	content: Exclude<ReturnType<typeof markdownBlocks>[number], {readonly kind: 'rule'}>,
	index: number
) {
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

// Why the open note needs a look, with Read again where it can help: a failed read, one still running, or an update of a kept copy. Read again keeps its words and its place, disabled, while the read it started runs, so the text under the notice never moves.
function problem(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	if (Predicate.isUndefined(note.indicator)) return false
	const retry = retryOf(screen, note)
	return Notice(h, {
		action:
			retry.shown &&
			screen
				.retryNote(Button(h, {disabled: retry.disabled}), 'click', note.id)
				.attr('aria-label', NOTE_WORDS.readAgain(note.title))
				.children(READ_AGAIN),
		text: lineOf(note.indicator.label, note.reason),
		tone: note.indicator.state === 'error' ? 'error' : undefined
	}).key('problem')
}

// The open note's tags in its head, each narrowing the notes to it as the rail over the list does.
function tagLinks(h: WebHost, screen: StashScreen, tags: readonly TagName[]) {
	if (Array.isReadonlyArrayEmpty(tags)) return undefined
	return Array.map(tags, tag =>
		screen
			.filter(
				TagLink(h, {href: filterHref(Option.some(tag)), label: `#${tag}`, spoken: filterBy(tag)}),
				ROW_OPEN,
				Option.some(tag)
			)
			.key(tag)
	)
}

// The open note as a reader sets it, with Open on its site and Delete at the bar's end: why it needs a look, then its headline, one line of who wrote it, where and when it was saved, its tags, its picture, its gist and its full text in one scroll with nothing dividing them.
export function article(h: WebHost, screen: StashScreen): PaneOptions<never> {
	return Option.match(screen.article, {
		// A note that is gone says so; one a search leaves out leaves no detail, as the list says.
		onNone: () => ({
			content: screen.articleMissing
				? () => Empty(h, {cause: NOTE_GONE, symbol: STATE_SYMBOLS.missing, title: NOT_FOUND})
				: Function.constUndefined,
			read: screen.articleRead,
			title: ''
		}),
		onSome: found => {
			const note = found.note
			const body = pipe(
				markdownBlocks(found.body, {owner: note}),
				Array.filter(content => content.kind !== 'rule'),
				Array.map((content, index) => block(h, screen, note, content, index))
			)
			return {
				content: () => [
					problem(h, screen, note),
					Article(h)
						.key(`story:${note.id}`)
						.children(
							ArticleHead(h, {meta: found.meta, tags: tagLinks(h, screen, found.tags), title: note.title}),
							cover(h, screen, note, found.body),
							Prose(h).children(
								String.isNonEmpty(found.gist) && ProseText(h, 'paragraph').key('gist').children(found.gist),
								body
							),
							// Under the gist, as on the iPhone: it lands once the text is known not to come, so nothing above it moves.
							found.summaryOnly && BlockLabel(h, {label: OFFLINE_SUMMARY})
						)
				],
				controls: Toolbar(h, {
					actions: [
						...Option.toArray(
							Option.map(note.link, href =>
								Control.cases.Link.make({
									href,
									id: 'open',
									label: openOn(note.mark.label),
									nativeSymbol: Option.some('safari'),
									primary: false,
									symbol: Option.some('arrow.up.right'),
									webLabel: Option.none()
								})
							)
						),
						// Delete stands in the bar itself: a menu holding one command is one press too many.
						...(screen.canCapture
							? [deleteItem(`ask:${note.id}`, {disabled: Array.contains(screen.waiting, note.id)})]
							: [])
					],
					choose: screen.rowChoice
				}),
				read: screen.articleRead,
				// The bar carries only its actions; the note's headline leads its text, whole.
				title: ''
			}
		}
	})
}
