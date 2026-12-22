import {Array, Function, Option, String, pipe} from 'effect'

import {countOf, durationFigure, figureText, inZone} from '@deslop/components/format'
import {Icon} from '@deslop/components/web'
import {Answer, AnswerLead} from '@deslop/components/web/answer'
import {ExternalLink} from '@deslop/components/web/detail'
import type {WebHost} from '@deslop/components/web/page'
import {Cell, Meta, RowExternal, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import {ACCESS} from '#inventory/screen.ts'
import {LoadBlock} from '#load/web.ts'
import {bytesLabel} from '#metrics/screen.ts'
import {chartTone} from '#overview/screen.ts'
import type {Overview} from '#overview/screen.ts'
import {programLabel} from '#processes/shared.ts'

const STOPS = {
	ended: {label: 'Ended', width: 'max-content'},
	memory: {end: true, label: 'Memory', optional: true, width: '80px'},
	ran: {end: true, label: 'Ran for', width: '72px'},
	why: {label: 'Why', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

const RUNS = {
	memory: {end: true, label: 'Memory now', width: '96px'},
	name: {label: 'Runs', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ColumnOptions>

const REACH = {
	name: {label: 'Address', width: 'minmax(0, 1fr)'},
	note: {end: true, label: 'Who', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

export type AppPage = Option.Option.Value<Overview['app']>

// How each run of the hour ended, the newest first: when, why, the most memory it held and how long it ran.
function stopsTable(h: WebHost, page: AppPage) {
	if (Array.isReadonlyArrayEmpty(page.stops)) return false
	return Table(h, {
		columns: [STOPS.ended, STOPS.why, STOPS.memory, STOPS.ran],
		key: 'stops',
		label: 'Ended runs',
		rows: Array.map(page.stops, (stop, index) =>
			TableRow(h, {key: `${index}`}).children(
				Cell(h, STOPS.ended).children(Text(h, {text: inZone(stop.at, 'minute')})),
				Cell(h, STOPS.why, {name: true}).children(Text(h, {text: stop.reason})),
				Cell(h, STOPS.memory).children(
					Option.getOrUndefined(Option.map(stop.memory, bytes => Text(h, {text: bytesLabel(bytes)})))
				),
				Cell(h, STOPS.ran).children(
					Option.getOrUndefined(Option.map(stop.ran, ran => Text(h, {text: figureText(durationFigure(ran))})))
				)
			)
		)
	})
}

// What it runs by program, with the memory each holds now.
function programsTable(h: WebHost, page: AppPage) {
	if (Array.isReadonlyArrayEmpty(page.programs)) return false
	return Table(h, {
		columns: [RUNS.name, RUNS.memory],
		key: 'programs',
		label: 'Programs',
		rows: Array.map(page.programs, program =>
			// A long name takes a second line, so how many of it run is never cut.
			TableRow(h, {key: program.name, wrap: true}).children(
				Cell(h, RUNS.name, {name: true}).children(Text(h, {text: programLabel(program)})),
				Cell(h, RUNS.memory).children(Text(h, {text: bytesLabel(program.memory)}))
			)
		)
	})
}

// Where it is reached beyond the address its title leads to, its requests in Scope, and its other ports.
function reachTable(h: WebHost, page: AppPage, first: Option.Option<AppPage['reach']['addresses'][number]>) {
	const links = [
		...pipe(
			page.reach.addresses,
			Array.drop(Option.isSome(first) ? 1 : 0),
			Array.map(site => ({
				href: site.url,
				id: site.id,
				note: site.line,
				title: site.title,
				tone: Option.getOrUndefined(site.tone)
			}))
		),
		...Option.toArray(
			Option.map(page.scope, scope => ({
				href: scope.url,
				id: 'scope',
				note: Option.match(scope.failures, {
					onNone: Function.constant(''),
					onSome: count => countOf(count, 'failure', 'failures')
				}),
				title: 'Scope',
				tone: Option.isSome(scope.failures) ? ('error' as const) : undefined
			}))
		)
	]
	if (Array.isReadonlyArrayEmpty([...links, ...page.reach.ports])) return false
	return Table(h, {
		columns: [REACH.name, REACH.note],
		headless: true,
		key: 'reach',
		label: 'Where it is reached',
		rows: [
			...Array.map(links, link =>
				TableRow(h, {key: link.id}).children(
					Cell(h, REACH.name, {name: true}).children(
						RowExternal(h, {href: link.href}).children(Text(h, {text: link.title})),
						Icon(h, 'arrow.up.right', 14)
					),
					Cell(h, REACH.note).children(
						String.isNonEmpty(link.note) && Meta(h, link.note, Option.none(), {tone: link.tone})
					)
				)
			),
			...Array.map(page.reach.ports, found =>
				TableRow(h, {key: `port:${found.port}`}).children(
					Cell(h, REACH.name, {name: true}).children(Text(h, {text: `Port ${found.port}`})),
					Cell(h, REACH.note).children(Meta(h, found.line))
				)
			)
		]
	})
}

// One app: its name with why it needs the person or how long it has run, its CPU with each restart, its memory, how its runs ended, what it runs and where it is reached.
export function appPage(h: WebHost, page: AppPage) {
	const tone = Option.liftPredicate(page.entry.tone, () => page.entry.needs)
	const first = Option.filter(Array.head(page.reach.addresses), site => Option.isNone(site.tone))
	return Answer(h)
		.key(page.entry.id)
		.children(
			AnswerLead(h, {
				// Its address, which says so only where anyone can open it, or when a job runs next.
				end: pipe(
					first,
					Option.map(site => [
						site.line === ACCESS.public && Meta(h, ACCESS.public),
						ExternalLink(h, {href: site.url, title: site.line}).children(site.title)
					]),
					Option.orElse(() => Option.map(page.next, next => [Meta(h, `Next run ${next}`)])),
					Option.getOrUndefined
				),
				named: true,
				note: {text: Option.getOrElse(page.entry.line, Function.constant('')), tone},
				value: {text: page.entry.title, tone: Option.none()}
			}),
			Array.map(page.charts, (chart, index) =>
				LoadBlock(h, chart, {
					height: index === 0 ? 'clamp(160px, 26dvh, 320px)' : 'clamp(96px, 12dvh, 160px)',
					hover: page.entry.id,
					tone: chartTone(page, chart)
				})
			),
			stopsTable(h, page),
			programsTable(h, page),
			reachTable(h, page, first)
		)
}
