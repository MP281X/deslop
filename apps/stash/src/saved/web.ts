import {Array, Function, Option, Predicate, String, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import {NOT_FOUND} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import type {Press} from '@deslop/components/model'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Article, ArticleHead} from '@deslop/components/web/article'
import {Button, Toolbar} from '@deslop/components/web/controls'
import {
	BlockLabel,
	Columns,
	ExternalLink,
	Prose,
	ProseCode,
	ProseItem,
	ProseList,
	ProseStyled,
	ProseText
} from '@deslop/components/web/detail'
import {Empty, Notice} from '@deslop/components/web/feedback'
import {List} from '@deslop/components/web/list'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Lightbox, PhotoGrid, PhotoOpen} from '@deslop/components/web/photos'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Picture} from '@deslop/components/web/status'
import {Cell, Matched, Meta, RowTarget, TableRow, Text} from '@deslop/components/web/table'
import type {Target} from '@deslop/components/web/table'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {OFFLINE_SUMMARY} from './screen.ts'

import {NOTES, NOTE_GONE, NOTE_WORDS, PICTURES, READ_AGAIN, lineOf, noteTone, openOn} from '#notes/screen.ts'
import type {libraryRow} from '#notes/screen.ts'
import {inlineRuns, markdownBlocks, pictureGroups} from '#notes/shared.ts'
import type {InlinePicture, MarkdownRun} from '#notes/shared.ts'
import {COLUMNS, ROW_HEIGHT, TRACKS, kindMark, thumbnail} from '#notes/web.ts'

// Read again sits where a failed read shows. While the scheduler owns the next attempt, a write runs or the read it started, it stays in its place, disabled, so nothing beside it moves.
function retryOf(screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	const rereading = Array.contains(screen.rereading, note.id)
	return {
		disabled: rereading || Array.contains(screen.waiting, note.id) || note.indicator?.state !== 'error',
		shown: screen.canCapture && (note.indicator?.state === 'error' || rereading || note.status === 'failed')
	}
}

// A note's row: its picture, or its kind's symbol where it has none, its title opening it beside the list, and its site's icon before who posted it, or its state word first, in that state's ink while it needs a look. A search marks what it found in both.
export function entry(h: WebHost, note: ReturnType<typeof libraryRow>, screen: StashScreen) {
	const list = screen.rows
	const opens = {
		href: StashRoute.Article.href({params: {id: note.id}, search: list.search}),
		open: link => list.openArticle(link, ROW_OPEN, note.id)
	} satisfies Target<never>
	// A state stands before the source in words, and the open note says why; an icon that failed gives way to them as well.
	const icon = Option.filter(screen.icon(note), () => String.isEmpty(note.state))
	const line = Option.isNone(icon) ? lineOf(note.state, note.from) : note.line
	return TableRow(h, {busy: Array.contains(screen.waiting, note.id), key: note.id}).children(
		Cell(h, COLUMNS.picture).children(
			Option.match(screen.picture(note), {
				onNone: () => kindMark(h, note),
				// One that fails gives way to its kind's symbol.
				onSome: src => list.pictureFailed(thumbnail(h, src), 'error', src)
			})
		),
		Cell(h, COLUMNS.name, {name: true}).children(
			RowTarget(h, opens, {
				current: Option.exists(screen.article, shown => shown.note.id === note.id),
				label: note.title
			}).children(Option.match(list.found, {onNone: () => note.title, onSome: match => Matched(h, match(note.title))})),
			Meta(
				h,
				line,
				Option.map(list.found, match => match(line)),
				{
					icon: pipe(
						icon,
						Option.map(src => ({
							label: note.facts === note.from ? '' : note.mark.label,
							lost: ((el, event) => list.pictureFailed(el, event, src)) satisfies Press,
							src
						})),
						Option.getOrUndefined
					),
					tone: Option.getOrUndefined(noteTone(note))
				}
			)
		),
		Cell(h, COLUMNS.figure).children(Text(h, {text: note.figure}))
	)
}

// What a note's row offers under a right click, a long press or its own keys, and the open note under More.
export function noteActions(screen: StashScreen, note: ReturnType<typeof libraryRow>, options: {open: boolean}) {
	const retry = retryOf(screen, note)
	const own = options.open ? 'delete' : 'remove'
	return [
		...(retry.shown
			? [
					Control.cases.Command.make({
						destructive: false,
						disabled: retry.disabled,
						id: `retry:${note.id}`,
						label: READ_AGAIN,
						symbol: Option.some('arrow.clockwise')
					})
				]
			: []),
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
		...(screen.canCapture
			? [deleteItem(`${own}:${note.save}`, {disabled: Array.contains(screen.waiting, note.id)})]
			: [])
	]
}

// Notes, newest first.
export function notesList(h: WebHost, notes: readonly ReturnType<typeof libraryRow>[], screen: StashScreen) {
	// Each save is a row of its own, so a menu left open or a key just pressed on one never acts on a later save of its link.
	const rows = Array.map(notes, note => ({id: note.save, note}))
	return List(h, {
		columns: TRACKS,
		current: Option.map(screen.article, shown => shown.note.save),
		groups: [{key: 'notes', rows}],
		key: 'notes',
		label: NOTES,
		menu: found => ({
			choose: screen.rowChoice,
			items: noteActions(screen, found.note, {open: false}),
			label: found.note.title
		}),
		row: found => entry(h, found.note, screen),
		rowHeight: ROW_HEIGHT
	})
}

// A note's picture, a tap from the viewer: alone it keeps its own shape, reserved before it loads, and in a grid it fills its tile. One that cannot load gives way to the others.
function picture(h: WebHost, screen: StashScreen, found: InlinePicture, options: {readonly tile: boolean}) {
	// A picture whose shape the article names keeps its box from the first frame.
	const size = options.tile ? undefined : Option.getOrUndefined(found.size)
	return screen
		.viewPicture(PhotoOpen(h, NOTE_WORDS.openPicture(found.alt)).key(found.src), 'click', found.src)
		.children(screen.pictureFailed(Picture(h, found.src, {alt: found.alt, size}), 'error', found.src))
}

function inline(h: WebHost, runs: readonly MarkdownRun[]) {
	return Array.map(runs, (run, index) => {
		if (Option.isSome(run.image)) return false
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
	note: ReturnType<typeof libraryRow>,
	content: Exclude<ReturnType<typeof markdownBlocks>[number], {readonly kind: 'rule'}>,
	index: number
) {
	if (content.kind === 'heading') {
		return [
			ProseText(h, content.level <= 2 ? 'heading' : 'subheading')
				.key(`${index}`)
				.children(inline(h, inlineRuns(content.text, note)))
		]
	}
	if (content.kind === 'list' || content.kind === 'ordered') {
		return [
			ProseList(h, content.kind)
				.key(`${index}`)
				.children(
					...Array.map(content.items, (item, at) =>
						ProseItem(h)
							.key(`${at}`)
							.children(inline(h, inlineRuns(item, note)))
					)
				)
		]
	}
	if (content.kind === 'quote') {
		return [
			ProseText(h, 'quote')
				.key(`${index}`)
				.children(inline(h, inlineRuns(content.text, note)))
		]
	}
	if (content.kind === 'code') return [ProseCode(h, content.text).key(`${index}`)]
	// A paragraph's words; its pictures stand in the column beside them.
	return pipe(
		pictureGroups(content.text, note),
		Array.filter(group => Array.isReadonlyArrayEmpty(group.pictures)),
		Array.map((group, at) => ProseText(h, 'paragraph').key(`${index}:${at}`).children(inline(h, group.runs)))
	)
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
		// Why the last read failed says nothing of the one it waits for.
		text: note.indicator.state === 'error' ? lineOf(note.indicator.label, note.reason) : note.indicator.label,
		tone: note.indicator.state === 'error' ? 'error' : undefined
	}).key('problem')
}

// The open note: why it needs a look, then its headline, who wrote it, where and when it was saved, its gist and its full text in one scroll, with its pictures beside them where there is room and after them elsewhere.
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
				Array.flatMap((content, index) => block(h, note, content, index))
			)
			const rest = Array.drop(found.pictures, 1)
			const offered = noteActions(screen, note, {open: true})
			return {
				content: () => [
					problem(h, screen, note),
					Columns(h, {
						main: Article(h)
							.key(`story:${note.id}`)
							.children(
								ArticleHead(h, {href: Option.getOrUndefined(note.link), meta: found.meta, title: note.title}),
								Prose(h).children(
									String.isNonEmpty(found.gist) && ProseText(h, 'paragraph').key('gist').children(found.gist),
									body
								),
								// Under the gist, as on the iPhone: it lands once the text is known not to come, so nothing above it moves.
								found.summaryOnly && BlockLabel(h, {label: OFFLINE_SUMMARY})
							),
						side: Option.getOrUndefined(
							Option.map(Array.head(found.pictures), first => [
								picture(h, screen, {...first, size: Option.orElse(first.size, () => found.size)}, {tile: false}),
								Array.isReadonlyArrayNonEmpty(rest) &&
									PhotoGrid(h, {count: rest.length, label: NOTE_WORDS.pictures(rest.length)})
										.key('rest')
										.children(Array.map(rest, one => picture(h, screen, one, {tile: true})))
							])
						),
						sideLabel: PICTURES
					}).key(`columns:${note.id}`),
					// The picture tapped, over everything, turning through the note's others.
					Option.getOrUndefined(
						Option.map(screen.viewer, viewer =>
							Lightbox(h, {
								dismiss: screen.closeViewer,
								index: viewer.index,
								label: PICTURES,
								pictures: viewer.pictures,
								turned: screen.turnedViewer
							}).key(`viewer:${note.id}`)
						)
					)
				],
				read: screen.articleRead,
				title: '',
				// What its row offers, once the note is opened over its list.
				touch: Option.getOrUndefined(
					Option.map(Array.isReadonlyArrayNonEmpty(offered) ? screen.selection.id : Option.none(), () =>
						Toolbar(h, {
							actions: [
								Control.cases.Menu.make({
									disabled: false,
									// Of this very save, so an open one goes when a later save takes its place.
									id: `more:${note.save}`,
									items: offered,
									label: 'More',
									symbol: Option.some('ellipsis')
								})
							],
							choose: screen.rowChoice
						})
					)
				)
			}
		}
	})
}
