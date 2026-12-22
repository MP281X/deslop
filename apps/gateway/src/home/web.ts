import {Array, Function, Option, pipe} from 'effect'

import {SIGN_OUT} from '@deslop/components/components'
import {figureText} from '@deslop/components/format'
import {Button, Segmented, SegmentButton} from '@deslop/components/web/controls'
import {Block, Readout} from '@deslop/components/web/detail'
import {appHref} from '@deslop/components/web/links'
import type {WebHost} from '@deslop/components/web/page'
import {Sankey, SankeyPanel} from '@deslop/components/web/sankey'
import {navSections} from '@deslop/components/web/shell'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Cell, Meta, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'

import {PEOPLE_GROUPS, SECTIONS} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {personAction, personRow} from '#people/web.ts'
import {SpendRange} from '#usage/contract.ts'
import {spendContext} from '#usage/screen.ts'

const NAME = {label: 'Person', width: 'minmax(0, 1fr)'}
const ACTION = {end: true, label: 'Action', width: 'max-content'}

export function sidebar(screen: ListedScreen) {
	return navSections(SECTIONS, {
		current: 'usage',
		href: Function.constant('/'),
		press: () => (el, event) => screen.showEveryone(el, event)
	})
}

// Who wants access, then everyone under their name with what they are signed in on, each browser signed out from its row.
function people(h: WebHost, screen: ListedScreen) {
	return Table(h, {
		columns: [NAME, ACTION],
		groups: [
			Array.isReadonlyArrayNonEmpty(screen.requests) &&
				TableGroup(h, {
					count: screen.requests.length,
					key: 'waiting',
					rows: Array.map(screen.requests, person => personRow(h, person, {screen})),
					title: PEOPLE_GROUPS.waiting
				}),
			...Array.map(screen.people, person =>
				TableGroup(h, {
					key: person.id,
					rows: Array.map(person.seats, seat =>
						TableRow(h, {key: seat.id, lines: 1}).children(
							Cell(h, NAME, {name: true}).children(Text(h, {text: seat.title}), Meta(h, seat.value)),
							Cell(h, ACTION).children(
								Array.map(Option.toArray(seat.session), session =>
									screen
										.signOut(
											Button(h, {disabled: !session.ready, variant: 'ghost'}).attr(
												'aria-label',
												`${SIGN_OUT.label} ${seat.title}, ${person.name}`
											),
											'click',
											session.id
										)
										.children(SIGN_OUT.label)
								)
							)
						)
					),
					title: person.name,
					trailing: pipe(
						person.member,
						Option.filter(found => found.role === 'Member'),
						Option.map(found => personAction(h, screen, found, 'remove')),
						Option.toArray
					)
				})
			)
		],
		headless: true,
		key: 'people',
		label: 'People'
	})
}

export function page(h: WebHost, screen: ListedScreen) {
	return {
		content: () =>
			SankeyPanel(h, {
				chart: [
					Block(h, {key: 'spend', label: 'AI spend'}).children(
						Readout(
							h,
							Option.match(screen.usage, {
								onNone: () => ({context: 'AI spend', value: '—'}),
								onSome: usage => ({
									context: `${screen.spender} · ${spendContext(usage, screen.range)}`,
									value: figureText(usage.total.spend)
								})
							})
						)
					),
					Sankey(h, {
						...screen.flow,
						href: path => appHref('scope', path),
						manage: id => (el, event) => screen.manage(el, event, () => Option.some(id)),
						model: id => (el, event) => screen.highlight(el, event, () => Option.some(id)),
						writable: screen.flow.manageable && screen.keys.writable && !screen.keys.busy
					})
				],
				details: people(h, screen)
			}),
		controls: Segmented(h, 'Range').children(
			Array.map(SpendRange.literals, range =>
				screen.pickSpan(SegmentButton(h, {current: screen.picked.range === range, label: range}), 'click', range)
			)
		),
		read: screen.home.read,
		title: 'Gateway'
	} satisfies PaneOptions<never>
}
