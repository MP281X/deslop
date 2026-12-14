import {Array, Function, Option, String, pipe} from 'effect'

import {Control} from '@deslop/components/model'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {facts, headerActions} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import type {libraryRow} from '#notes/screen.ts'
import {image, thumbnail} from '#notes/web.ts'

// A save still being read, or one whose read failed, says so in place of its byline; a failed one it can read again offers Retry.
function state(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	if (note.status === 'ready') return Row.Line(h).children(note.byline)
	if (note.status === 'organizing' || Array.contains(screen.waiting, note.id)) {
		return Row.Line(h).attr('role', 'status').children('Reading…')
	}
	return Row.Line(h).class('stash-failed').attr('role', 'status').children(note.line)
}

function retry(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	return (
		note.status === 'failed' &&
		note.canRetry &&
		screen.canCapture &&
		screen.retryNote(Row.Action(h), 'click', note.id).children('Retry')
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

// A save in the list: its title, what Stash kept of it on one line and where it is from, with its picture trailing when it has one.
export function entry(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	return Row.Root(h, {busy: Array.contains(screen.waiting, note.id), key: note.id})
		.class('stash-row')
		.children(
			Row.Content(h, {current: current(screen, note), target: opens(screen, note)}).children(
				Row.Labels(h).children(
					Row.Title(h, {text: note.title}),
					String.isNonEmpty(note.description) &&
						note.description !== note.title &&
						h.span.class('stash-summary').children(note.description),
					state(h, screen, note)
				),
				Option.isSome(note.picture) && thumbnail(h, screen, note)
			),
			retry(h, screen, note)
		)
}

// The same collection as pictures: a save with one is a cell whose title wraps whole; one without stays a text row across the grid, with nothing standing in for a picture. The day leads its line, so a narrow cell only ever cuts a handle.
export function cell(h: WebHost, screen: StashScreen, note: ReturnType<typeof libraryRow>) {
	const meta = note.status === 'ready' ? Row.Line(h).children(`${note.day} · ${note.byline}`) : state(h, screen, note)
	if (Option.isNone(note.picture) || note.status !== 'ready') {
		return Row.Root(h, {busy: Array.contains(screen.waiting, note.id), key: note.id})
			.class('stash-text')
			.children(
				Row.Content(h, {current: current(screen, note), target: opens(screen, note)}).children(
					Row.Labels(h).children(Row.Title(h, {text: note.title, wrap: true}), meta)
				),
				retry(h, screen, note)
			)
	}
	const link = opens(screen, note)
	return h.div
		.key(note.id)
		.class('stash-cell')
		.attr('role', 'listitem')
		.children(
			link
				.open(RowLink(h, Option.some(link.href)))
				.attr('aria-current', current(screen, note) ? 'true' : undefined)
				.children(thumbnail(h, screen, note), h.span.class('stash-cell-title').children(note.title), meta)
		)
}

// The open save: its picture, title and summary, when it was saved and its tags, then what Stash kept of the post. Open leaves for the post; More holds Delete.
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
			return {
				content: () =>
					h.article
						.key(note.id)
						.class('stash-reader')
						.children(
							found.duplicate && h.p.class('stash-notice').attr('role', 'status').children('Already saved'),
							Option.isSome(note.picture) && h.span.class('stash-cover').children(image(h, screen, note)),
							h.h2.children(note.title),
							String.isNonEmpty(note.description) && h.p.class('stash-standfirst').children(note.description),
							note.status !== 'ready' &&
								h.p.class('stash-standfirst').children(state(h, screen, note), retry(h, screen, note)),
							facts(h, 'facts', [
								{label: 'Saved', value: note.day},
								...(Array.isReadonlyArrayNonEmpty(found.tags) ? [{label: 'Tags', value: tags}] : [])
							]),
							Array.isReadonlyArrayNonEmpty(paragraphs) &&
								h.section
									.key('kept')
									.class('split-section')
									.children(
										h.h2.children(found.summaryOnly ? 'Offline · Summary' : 'Description'),
										Array.map(paragraphs, (block, index) => h.p.key(`${index}`).children(block))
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
				read: screen.articleRead,
				title: note.byline
			}
		}
	})
}
