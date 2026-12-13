import {Array, Function, Number, Option, String, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel} from '@deslop/components/board'
import {colors} from '@deslop/components/styles'
import {Icon} from '@deslop/components/web'
import {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {chartCell, list} from '@deslop/components/web/split'

import type {DeployScreen} from '#app'

import {SECTIONS, shown} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {cover} from '#inventory/web.ts'
import {MACHINE, cpuBarsOf, cpuLabel, memoryAt, metersOf, usageOf} from '#machine/screen.ts'
import type {Board, Moment} from '#machine/screen.ts'
import {boardChart, momentOf, noticeSection, opening, picking} from '#machine/web.ts'
import type {Directory, Picked} from '#machine/web.ts'

type App = DeployScreen['list'][number]

// A row's content: a link that opens its item in place when it has one.
function opener(
	h: WebHost,
	open: ReturnType<typeof opening>,
	content: View.Input<never>,
	options: {readonly label?: string} = {}
) {
	const current = open.active ? 'true' : undefined
	if (open.link === undefined) return h.span.class('split-row-label').children(content)
	return open.link.open(
		RowLink(h, Option.some(open.link.href))
			.class('split-row-label')
			.attrs({'aria-current': current, 'aria-label': options.label})
			.children(content)
	)
}

// One service's memory over the range, slot for slot under the machine's CPU, on its own scale; the slot a tap chose stands out.
function trendCell(h: WebHost, board: Board, app: App, picked: Picked) {
	const id = Option.some(itemOwner(app.item))
	const readings = Array.map(board.moments, moment => memoryAt(moment, id))
	if (!Array.some(readings, Option.isSome)) return h.span.class('deploy-trend').attr('aria-hidden', 'true')
	const peak = Array.reduce(readings, 1e-6, (most, reading) =>
		Number.max(most, Option.getOrElse(reading, Function.constant(0)))
	)
	const chosen = Option.getOrUndefined(picked.at)
	return h.span
		.class('deploy-trend')
		.attrs({'aria-hidden': 'true', 'data-picking': chosen === undefined ? undefined : ''})
		.children(
			Array.map(readings, (reading, index) =>
				h.i
					.key(String.String(index))
					.attr('data-picked', index === chosen ? '' : undefined)
					.style({
						'--fill': `${Option.match(reading, {onNone: Function.constant(0), onSome: memory => Number.round(Number.max(memory / peak, 0.06) * 100, 1)})}%`
					})
			)
		)
}

// One service: its artwork and name, its state, then its CPU and RAM in the moment, or when a job runs next, and its memory over the range where there is room.
function serviceRow(
	h: WebHost,
	screen: DeployScreen,
	app: App,
	moment: Option.Option<Moment>,
	trend: Option.Option<{readonly board: Board; readonly picked: Picked}>
) {
	const open = opening(screen, app.id)
	const idle = app.job ? 'Waiting' : 'Stopped'
	const usage = usageOf(moment, app.item)
	const cells = app.job
		? [h.span.class('deploy-value').attr('data-wide', '').children(app.next)]
		: [
				h.span.class('deploy-value').children(h.span.class('deploy-hidden').children('CPU '), usage.cpu),
				h.span.class('deploy-value').children(h.span.class('deploy-hidden').children('RAM '), usage.memory),
				...Option.toArray(Option.map(trend, found => trendCell(h, found.board, app, found.picked)))
			]
	const label = [
		h.span.class('deploy-name').children(cover(h, app.item), h.span.class('split-name').children(app.title)),
		// What it is doing: its badge in the colour of its state when it has one, else whether it runs.
		Option.match(app.badge, {
			onNone: () =>
				h.span
					.class('deploy-state')
					.attr('data-quiet', app.item.running ? 'running' : '')
					.children(h.i.attr('aria-hidden', 'true'), app.item.running ? 'Running' : idle),
			// A word or two in the row, and the whole of it for VoiceOver and a hover.
			onSome: found =>
				h.span
					.class('deploy-state deploy-badge')
					.attrs({'data-tone': found.tone, title: found.label})
					.children(
						Icon(h, found.symbol, 15),
						h.span
							.attr('aria-hidden', 'true')
							.children(
								found.symbol === 'xmark.octagon' && found.text !== 'Failed' ? `Failed · ${found.text}` : found.text
							),
						h.span.class('deploy-hidden').children(found.label)
					)
		}),
		...cells,
		open.link !== undefined && h.span.class('deploy-go').children(Icon(h, 'chevron.right', 12))
	]
	return h.div
		.key(app.id)
		.class('split-row deploy-row')
		.attrs({'data-active': open.active ? '' : undefined, role: 'listitem'})
		.children(opener(h, open, label))
}

// The list: the machine's CPU over the range beside its RAM and disks, then every service with its state, its CPU and RAM in the moment a tap chose, and its memory over the range.
export function home(h: WebHost, screen: DeployScreen, directory: Directory) {
	const sections = Array.groupBy(screen.list, app => app.section)
	function rows(picked: Picked) {
		const found = Option.map(directory.board, board => ({board, ...momentOf(board, picked)}))
		const moment = Option.flatMap(found, entry => entry.moment)
		const trend = Option.map(directory.board, board => ({board, picked}))
		const name = Option.match(screen.machine, {
			onNone: Function.constant('CPU'),
			onSome: machine => `CPU · ${machine.name}`
		})
		const cpu = Option.map(found, entry =>
			h.div
				.key('cpu')
				.class('deploy-cpu')
				.children(
					h.div.children(
						h.small.children(
							Icon(h, 'cpu', 15),
							Option.match(picked.at, {
								onNone: () => name,
								onSome: at => `${name} · ${momentLabel(entry.board, screen.historyRange, at)}`
							})
						),
						h.strong.children(
							shown(
								Option.flatMap(entry.moment, read => read.cpu),
								cpuLabel
							)
						)
					),
					chartCell(h, {
						chart: boardChart(entry.board, screen, picked, {
							format: cpuLabel,
							height: '52px',
							label: 'Machine CPU',
							up: cpuBarsOf(entry.board, colors.accent.deploy)
						}),
						total: Option.none()
					})
				)
		)
		// The machine's RAM and disks as two meters, which open the machine's page.
		const meters = Option.map(screen.machine, machine => {
			const open = opening(screen, MACHINE)
			const readings = metersOf(machine, moment)
			const content = Array.map(readings, meter =>
				h.span
					.key(meter.label)
					.class('deploy-meter')
					.attr('data-tone', meter.warning ? 'warning' : undefined)
					.style({'--fill': `${Number.round(meter.fraction * 100, 1)}%`})
					.children(
						h.span.children(Icon(h, meter.label === 'RAM' ? 'memorychip' : 'internaldrive', 16), meter.label),
						// The used figure large, what there is beside it small.
						h.strong.children(
							Array.headNonEmpty(String.split(meter.value, ' / ')),
							pipe(
								meter.value,
								String.split(' / '),
								Array.drop(1),
								Array.match({
									onEmpty: Function.constUndefined,
									onNonEmpty: whole => h.small.children(` / ${Array.join(whole, ' / ')}`)
								})
							)
						),
						h.i.attr('aria-hidden', 'true')
					)
			)
			return h.div
				.key('machine')
				.class('split-row deploy-meters')
				.attr('data-active', open.active ? '' : undefined)
				.children(
					opener(h, open, content, {
						label: `${machine.name}: ${pipe(
							readings,
							Array.map(meter => `${meter.label} ${meter.value}`),
							Array.join(', ')
						)}`
					})
				)
		})
		return h.div
			.key('board')
			.class('deploy-board')
			.children(
				(Option.isSome(cpu) || Option.isSome(meters)) &&
					h.div
						.key('totals')
						.class('deploy-totals')
						.children(...Option.toArray(cpu), ...Option.toArray(meters)),
				noticeSection(h, screen, 'history', screen.historyNotice),
				...Array.map(SECTIONS, title => {
					const apps = sections[title] ?? []
					return (
						Array.isReadonlyArrayNonEmpty(apps) &&
						h.div
							.key(title)
							.class('deploy-table')
							.attr('data-trend', Option.isSome(trend) ? '' : undefined)
							.children(
								h.div
									.class('deploy-head')
									.children(
										h.h2.children(title),
										h.span.attrs({'aria-hidden': 'true', 'data-state': ''}).children('State'),
										...(title === 'Jobs'
											? [h.span.attrs({'aria-hidden': 'true', 'data-wide': ''}).children('Next run')]
											: [
													h.span.attr('aria-hidden', 'true').children('CPU'),
													h.span.attr('aria-hidden', 'true').children('RAM'),
													...Option.toArray(
														Option.map(trend, () =>
															h.span
																.attrs({'aria-hidden': 'true', 'data-trend': ''})
																.children(`RAM · ${screen.historyRange}`)
														)
													)
												])
									),
								h.div
									.attrs({'aria-label': title, role: 'list'})
									.children(Array.map(apps, app => serviceRow(h, screen, app, moment, trend)))
							)
					)
				})
			)
	}
	return Option.match(directory.board, {
		onNone: () => list(h, {key: 'home', rows: rows({at: Option.none(), watch: undefined})}),
		onSome: board => picking(h, 'home', screen, board, picked => list(h, {key: 'home', rows: rows(picked)}))
	})
}
