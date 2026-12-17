import {Array, Function, Option, Predicate, Schema, String} from 'effect'

import {Mount} from 'effect/ui'

import {NOT_FOUND} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import {IconButton} from '@deslop/components/web/controls'
import {Prose, ProseText} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import {watch} from '@deslop/components/web/layout'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Cell, Meta, RowMore, RowTarget, Table, TableGroup, TableRow} from '@deslop/components/web/table'

import type {StashScreen} from '#app'

import {absenceConfirmed} from './screen.ts'
import type {ruleSections} from './screen.ts'
import {NO_RULES, RULE_GROUPS} from './shared.ts'

import {noteMark, COLUMNS} from '#notes/web.ts'
import {TRACKS, entry, opens} from '#saved/web.ts'

// A detail with nothing to show, once the notes confirm it, is a quiet state rather than a failure.
function unavailable(h: WebHost, screen: StashScreen, empty: {readonly symbol: SymbolName; readonly title: string}) {
	const confirmed = absenceConfirmed(screen.shownRead)
	return {
		content: confirmed ? () => Empty(h, empty) : Function.constUndefined,
		read: confirmed ? READY : screen.shownRead,
		title: ''
	} satisfies PaneOptions<never>
}

// A note can occur in several rules and again in Notes. Remember the actual link and
// its position inside the detail, so reflow during a fold does not change the return point.
function trackPosition(
	node: HTMLElement,
	pane: HTMLElement,
	scroll: HTMLElement,
	input: {readonly returning: boolean}
) {
	function position(link: HTMLElement) {
		return link.getBoundingClientRect().top - scroll.getBoundingClientRect().top
	}
	function opened(event: Event) {
		if (!(event.target instanceof HTMLAnchorElement)) return
		const key = event.target.closest('[data-source]')?.getAttribute('data-source')
		if (Predicate.isNotNullish(key)) {
			pane.setAttribute('data-source-key', key)
			pane.setAttribute('data-source-offset', `${position(event.target)}`)
		}
	}
	const key = pane.dataset['sourceKey']
	const offset = Option.getOrUndefined(
		Schema.decodeUnknownOption(Schema.FiniteFromString)(pane.dataset['sourceOffset'])
	)
	pane.removeAttribute('data-source-key')
	pane.removeAttribute('data-source-offset')
	if (input.returning && Predicate.isNotUndefined(key) && Predicate.isNotUndefined(offset)) {
		const link = node.querySelector<HTMLAnchorElement>(`[data-source="${CSS.escape(key)}"] a`)
		if (Predicate.isNotNull(link)) {
			scroll.scrollBy({behavior: 'instant', top: position(link) - offset})
			if (
				node.ownerDocument.activeElement === node.ownerDocument.body ||
				node.ownerDocument.activeElement?.matches('[data-back]') === true
			) {
				link.focus({preventScroll: true})
				link.scrollIntoView({block: 'nearest'})
			}
		}
	}
	node.addEventListener(ROW_OPEN, opened, true)
	return () => {
		node.removeEventListener(ROW_OPEN, opened, true)
	}
}

const RulePosition = Mount.makeStream(
	'Stash/RulePosition',
	{args: {returning: Schema.Boolean}},
	(node: HTMLElement, input) =>
		watch<never>(() => {
			const pane = node.closest<HTMLElement>('[data-pane]')
			const scroll = node.closest<HTMLElement>('[data-scroll]')
			if (Predicate.isNull(pane) || Predicate.isNull(scroll)) return Function.constVoid
			return trackPosition(node, pane, scroll, {returning: input.returning})
		})
)

// A note a rule cites: the row opens the note, and its chevron shows the passage the rule draws on under it.
function citation(
	h: WebHost,
	screen: StashScreen,
	source: ReturnType<typeof ruleSections>['added'][number]['cited'][number]
) {
	return [
		TableRow(h, {key: source.key})
			.attr('data-source', source.key)
			.children(
				Cell(h, COLUMNS.name, {name: true}).children(
					noteMark(h, screen, source.note),
					RowTarget(h, opens(screen, source.note, Option.some(source.tag)), {
						label: `Open note, ${source.note.title}`
					}).children(source.note.title),
					Meta(h, String.isNonEmpty(source.note.byline) ? source.note.byline : source.note.mark.label)
				),
				Cell(h, COLUMNS.state).children(
					screen.toggleSource(
						IconButton(h, {
							label: `${source.expanded ? 'Hide' : 'Show'} the passage from ${source.note.title}`,
							symbol: source.expanded ? 'chevron.down' : 'chevron.right'
						}).attr('aria-expanded', source.expanded ? 'true' : 'false'),
						'click',
						source.key,
						source.note.id
					)
				),
				Cell(h, COLUMNS.saved).children(source.note.day)
			),
		source.expanded &&
			RowMore(h, `${source.key}:passage`).children(Prose(h).children(ProseText(h, 'quote').children(source.text)))
	]
}

// A group of rules, each its title and words over the notes it cites.
function rules(h: WebHost, screen: StashScreen, title: string, lines: ReturnType<typeof ruleSections>['added']) {
	return (
		Array.isReadonlyArrayNonEmpty(lines) &&
		TableGroup(h, {
			count: lines.length,
			key: title,
			rows: Array.flatMap(lines, line => [
				RowMore(h, line.key).children(
					Prose(h).children(ProseText(h, 'heading').children(line.title), ProseText(h, 'paragraph').children(line.rule))
				),
				...Array.flatMap(line.cited, source => citation(h, screen, source))
			]),
			title
		})
	)
}

// A tag's rules beside the list: what was added and changed over the range, every other rule, then the tag's notes.
export function detail(h: WebHost, screen: StashScreen): PaneOptions<never> {
	return Option.match(screen.detail, {
		// A search that found nothing leaves the detail empty, as the list says why; otherwise no tag has rules yet.
		onNone: () =>
			String.isEmpty(String.trim(screen.searchText))
				? unavailable(h, screen, {symbol: 'book.closed.fill', title: NO_RULES})
				: {content: Function.constUndefined, read: READY, title: ''},
		onSome: found => {
			if (Array.isReadonlyArrayEmpty(found.notes) && Option.isSome(screen.selection.id)) {
				return unavailable(h, screen, {symbol: 'doc.text', title: NOT_FOUND})
			}
			return {
				content: () =>
					Table(h, {
						columns: TRACKS,
						groups: [
							rules(h, screen, RULE_GROUPS.added, found.added),
							rules(h, screen, RULE_GROUPS.changed, found.changed),
							rules(h, screen, 'Rules', found.rest),
							Array.isReadonlyArrayNonEmpty(found.notes) &&
								TableGroup(h, {
									count: found.notes.length,
									key: 'notes',
									rows: Array.map(found.notes, note =>
										entry(h, note, {screen, tag: Option.some(found.tag)}).attr('data-source', note.id)
									),
									title: 'Notes'
								})
						],
						headless: true,
						key: `rules:${found.tag}`,
						label: String.capitalize(found.tag)
					}).onMount(RulePosition({returning: Option.isSome(screen.returned)})),
				lead: Icon(h, 'tag', 16),
				read: screen.pageRead,
				subtitle: Option.getOrUndefined(found.updated),
				title: String.capitalize(found.tag)
			}
		}
	})
}
