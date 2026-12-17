import {Array, Function, Option, Predicate, String, pipe} from 'effect'

import {NOT_FOUND, countFormat, countOf} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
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
import {Chip, Mark, Picture} from '@deslop/components/web/status'
import {Cell, Matched, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {Target} from '@deslop/components/web/table'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {OFFLINE_SUMMARY} from './screen.ts'

import {PAGES} from '#home/shared.ts'
import type {TagName} from '#notes/contract.ts'
import {
	ALREADY_SAVED,
	NOTE_WORDS,
	READING,
	READ_AGAIN,
	SAVED_COPY,
	SAVE_GONE,
	openOn,
	type libraryRow
} from '#notes/screen.ts'
import {inlineRuns, markdownBlocks} from '#notes/shared.ts'
import {COLUMNS, image, noteMark, sourceLogo, tagHref} from '#notes/web.ts'
import {ADDED_RULES} from '#rules/shared.ts'

export const TRACKS = [COLUMNS.name, COLUMNS.state, COLUMNS.saved]

// What a save says of itself beyond its words: still being read or a read that failed.
function indicatorOf(screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	return Array.contains(screen.waiting, note.id) ? READING : note.indicator
}

// Read again sits where the failure shows; while the scheduler owns the next attempt, or a write runs, there is none.
function canRetry(screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	return note.indicator?.state === 'error' && !Array.contains(screen.waiting, note.id) && screen.canCapture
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
		open: link =>
			Option.match(tag, {
				onNone: () => screen.openArticle(link, ROW_OPEN, note.id),
				onSome: from => screen.openSource(link, ROW_OPEN, note.id, from)
			})
	} satisfies Target<never>
}

// On the page a save's picture and the link that opens it beside the list, each with what a search found marked.
function linkedName(
	h: WebHost,
	screen: StashScreen,
	note: ReturnType<typeof libraryRow>,
	options: {readonly label: string; readonly tag: Option.Option<TagName>}
) {
	// A search's results mark what it found in each save's title and byline.
	const found = Option.isNone(options.tag) && Option.isSome(screen.home.results)
	return [
		noteMark(h, screen, note),
		RowTarget(h, opens(screen, note, options.tag), {
			current: Option.exists(screen.article, shown => shown.note.id === note.id),
			label: note.title
		}).children(found ? Matched(h, screen.matchText(note.title)) : note.title),
		Meta(
			h,
			options.label,
			Option.liftPredicate(screen.matchText(options.label), () => found)
		)
	]
}

// A save's row: its picture or source, its title, who posted it or why its read failed, then its state with Read again, and the day it was saved. On the page the row opens the save beside the list; an MCP view passes the row alone and draws it read-only, its source as its mark.
export function entry(
	h: WebHost,
	note: ReturnType<typeof libraryRow>,
	options: {readonly screen?: StashScreen; readonly tag?: Option.Option<TagName>} = {}
) {
	const indicator = Predicate.isUndefined(options.screen) ? note.indicator : indicatorOf(options.screen, note)
	const byline = String.isNonEmpty(note.byline) ? note.byline : note.mark.label
	const label =
		note.status === 'failed'
			? note.line
			: pipe([byline, note.pictureCount], Array.filter(String.isNonEmpty), Array.join(' · '))
	return TableRow(h, {
		busy: Predicate.isNotUndefined(options.screen) && Array.contains(options.screen.waiting, note.id),
		key: note.id
	}).children(
		Cell(h, COLUMNS.name, {name: true}).children(
			Predicate.isUndefined(options.screen)
				? [sourceLogo(h, note), Text(h, {text: note.title}), Meta(h, label)]
				: linkedName(h, options.screen, note, {label, tag: options.tag ?? Option.none()})
		),
		Cell(h, COLUMNS.state).children(
			Predicate.isNotUndefined(indicator) && Chip(h, {label: indicator.label, tone: indicator.state}),
			Predicate.isNotUndefined(options.screen) &&
				canRetry(options.screen, note) &&
				options.screen.retryNote(
					IconButton(h, {label: NOTE_WORDS.readAgain(note.title), symbol: 'arrow.clockwise'}),
					'click',
					note.id
				)
		),
		Cell(h, COLUMNS.saved).children(note.day)
	)
}

// Every save, newest first, in the list's one table.
export function saves(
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
		key: options.key ?? 'saves',
		label: PAGES.saves,
		// Some of more saves: grouped as the search's results group them, saying how many of how many.
		...(total > notes.length
			? {
					groups: [
						TableGroup(h, {
							key: 'saves',
							rows,
							title: PAGES.saves,
							trailing: `${countFormat.format(notes.length)} of ${countOf(total, 'save', 'saves')}`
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

// Why the open save needs a look, with Read again where it can help: a failed read, one still running, or an update of a kept copy.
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

// The rules the open save added, each where it stands on its tag's page; a row opens that page.
function addedRows(
	h: WebHost,
	screen: StashScreen,
	rules: NonNullable<Option.Option.Value<StashScreen['article']>>['rules']
) {
	return (
		Array.isReadonlyArrayNonEmpty(rules) &&
		Block(h, {flush: true, key: 'rules', label: ADDED_RULES}).children(
			BlockLabel(h, {count: rules.length, label: ADDED_RULES}),
			Table(h, {
				columns: [COLUMNS.name, COLUMNS.place],
				headless: true,
				key: 'rules',
				label: ADDED_RULES,
				rows: Array.map(rules, rule =>
					TableRow(h, {key: rule.key}).children(
						Cell(h, COLUMNS.name, {name: true}).children(
							Mark(h, {symbol: 'list.bullet'}),
							RowTarget(
								h,
								{href: tagHref(screen, rule.tag), open: link => screen.openTag(link, ROW_OPEN, rule.tag)},
								{label: `${rule.rule}, ${rule.tag}, rule ${rule.place}`}
							).children(rule.rule),
							Meta(h, rule.tag)
						),
						Cell(h, COLUMNS.place).children(rule.place)
					)
				)
			})
		)
	)
}

// The open save's tags, each a row that opens the tag's rules beside the list.
function tagRows(h: WebHost, screen: StashScreen, tags: readonly TagName[]) {
	return (
		Array.isReadonlyArrayNonEmpty(tags) &&
		Block(h, {flush: true, key: 'tags', label: 'Tags'}).children(
			BlockLabel(h, {count: tags.length, label: 'Tags'}),
			Table(h, {
				columns: [COLUMNS.name],
				headless: true,
				key: 'tags',
				label: 'Tags',
				rows: Array.map(tags, tag =>
					TableRow(h, {key: tag}).children(
						Cell(h, COLUMNS.name, {name: true}).children(
							Mark(h, {symbol: 'tag'}),
							RowTarget(h, {href: tagHref(screen, tag), open: link => screen.openTag(link, ROW_OPEN, tag)}).children(
								tag
							)
						)
					)
				)
			})
		)
	)
}

// The open save: where it is from and when it was saved in the bar, with Open and Delete at its end; then why it needs a look, its picture, title, the post's own words, and its tags.
export function article(h: WebHost, screen: StashScreen): PaneOptions<never> {
	return Option.match(screen.article, {
		// A save that is gone says so; one a search leaves out leaves the detail empty, as the list is.
		onNone: () => ({
			content: screen.articleMissing
				? () => Empty(h, {cause: SAVE_GONE, symbol: 'doc.text', title: NOT_FOUND})
				: Function.constUndefined,
			read: screen.articleRead,
			title: ''
		}),
		onSome: found => {
			const note = found.note
			const body = Array.map(markdownBlocks(found.body, {owner: note}), (content, index) =>
				block(h, screen, note, content, index)
			)
			return {
				content: () => [
					found.duplicate && Notice(h, {text: ALREADY_SAVED}).key('duplicate'),
					problem(h, screen, note),
					Block(h, {key: `story:${note.id}`}).children(
						found.summaryOnly && BlockLabel(h, {label: OFFLINE_SUMMARY}),
						Prose(h).children(
							image(h, screen, note, note.title),
							ProseText(h, 'title').children(note.title),
							String.isNonEmpty(note.description) && ProseText(h, 'paragraph').children(note.description),
							body
						)
					),
					tagRows(h, screen, found.tags),
					addedRows(h, screen, found.rules)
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
						Control.cases.Command.make({
							destructive: true,
							disabled: !screen.canCapture || Array.contains(screen.waiting, note.id),
							id: `ask:${note.id}`,
							label: 'Delete',
							symbol: Option.some('trash')
						})
					],
					choose: screen.rowChoice
				}),
				lead: noteMark(h, screen, note),
				read: screen.articleRead,
				subtitle: found.saved,
				title: String.isNonEmpty(note.byline) ? `${note.mark.label} · ${note.byline}` : note.mark.label
			}
		}
	})
}
