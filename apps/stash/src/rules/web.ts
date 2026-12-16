import {Array, Function, Option, Predicate, Schema, String} from 'effect'

import {Mount} from 'effect/ui'

import {PaneRead} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import {watch} from '@deslop/components/web/layout'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {figureSection, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {StashScreen} from '#app'

import {absenceConfirmed} from './screen.ts'
import type {ruleSections} from './screen.ts'

import {sourceIcon} from '#notes/web.ts'
import {entry, opens} from '#saved/web.ts'

function unavailable(screen: StashScreen, line: string) {
	return {
		content: Function.constUndefined,
		read: absenceConfirmed(screen.shownRead) ? PaneRead.Failed({message: line, retry: false}) : screen.shownRead,
		title: ''
	} satisfies ColumnOptions<never>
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

function citation(
	h: WebHost,
	screen: StashScreen,
	source: ReturnType<typeof ruleSections>['added'][number]['cited'][number]
) {
	const target = opens(screen, source.note, Option.some(source.tag))
	return h.div
		.key(source.key)
		.class('stash-citation')
		.attr('data-source', source.key)
		.children(
			screen
				.toggleSource(
					h.button.attrs({'aria-expanded': source.expanded ? 'true' : 'false', type: 'button'}),
					'click',
					source.key,
					source.note.id
				)
				.children(
					sourceIcon(h, source.note),
					Row.Labels(h).children(
						Row.Title(h, {text: source.note.title, wrap: true}),
						Row.Line(h).children(String.isNonEmpty(source.note.byline) ? source.note.byline : source.note.mark.label)
					),
					h.span.attr('aria-hidden', 'true').children(source.expanded ? '−' : '+')
				),
			source.expanded &&
				h.div.class('stash-excerpt').children(
					h.p.children(source.text),
					target
						.open(RowLink(h, Option.some(target.href)))
						.attr('aria-label', `Open note, ${source.note.title}`)
						.children('Open note')
				)
		)
}

function rules(h: WebHost, screen: StashScreen, title: string, lines: ReturnType<typeof ruleSections>['added']) {
	return Array.map(lines, (line, index) =>
		figureSection(
			h,
			line.key,
			index === 0 ? title : '',
			h.article.class('stash-rule').children(
				h.h3.children(line.title),
				h.p.children(line.rule),
				Array.map(line.cited, source => citation(h, screen, source))
			)
		)
	)
}

export function detail(h: WebHost, screen: StashScreen): ColumnOptions<never> {
	return Option.match(screen.detail, {
		onNone: () => unavailable(screen, 'No rules yet'),
		onSome: found => {
			if (Array.isReadonlyArrayEmpty(found.notes) && Option.isSome(screen.selection.id)) {
				return unavailable(screen, 'Not found')
			}
			return {
				content: () =>
					list(h, {
						key: `rules:${found.tag}`,
						rows: [
							...rules(h, screen, 'Added', found.added),
							...rules(h, screen, 'Changed', found.changed),
							...rules(h, screen, found.added.length + found.changed.length > 0 ? 'Rules' : '', found.rest),
							Array.isReadonlyArrayNonEmpty(found.notes) &&
								section(
									h,
									'notes',
									'Notes',
									Array.map(found.notes, note =>
										entry(h, screen, note, Option.some(found.tag)).attr('data-source', note.id)
									)
								)
						]
					}).onMount(RulePosition({returning: Option.isSome(screen.returned)})),
				lead: Icon(h, 'tag', 16),
				read: screen.pageRead,
				subtitle: Option.getOrUndefined(found.updated),
				title: String.capitalize(found.tag)
			}
		}
	})
}
