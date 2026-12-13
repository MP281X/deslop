import {Array, Function, Number, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel} from '@deslop/components/board'
import {Icon} from '@deslop/components/web'
import {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {chartCell, list} from '@deslop/components/web/split'

import type {DeployScreen} from '#app'

import {SECTIONS, shown} from '#inventory/screen.ts'
import {MACHINE, cpuBarsOf, cpuLabel, metersOf, usageOf} from '#machine/screen.ts'
import type {Moment} from '#machine/screen.ts'
import {HUE, boardChart, momentOf, noticeSection, opening, picking} from '#machine/web.ts'
import type {Directory, Picked} from '#machine/web.ts'

// A row's content: a link that opens its item in place when it has one.
function opener(
	h: WebHost,
	open: ReturnType<typeof opening>,
	content: View.Input<never>,
	options: {readonly label?: string} = {}
) {
	const current = open.active === 'chosen' ? 'true' : undefined
	if (open.link === undefined) return h.span.class('split-row-label').children(content)
	return open.link.open(
		RowLink(h, Option.some(open.link.href))
			.class('split-row-label')
			.attrs({'aria-current': current, 'aria-label': options.label})
			.children(content)
	)
}

// One service: its name and badge, then its CPU and RAM in the moment, or when a job runs next.
function serviceRow(
	h: WebHost,
	screen: DeployScreen,
	app: DeployScreen['list'][number],
	moment: Option.Option<Moment>
) {
	const open = opening(screen, app.id)
	const usage = usageOf(moment, app.item)
	const cells = app.job
		? [h.span.class('deploy-value').attr('data-wide', '').children(app.next)]
		: [
				h.span.class('deploy-value').children(h.span.class('deploy-hidden').children('CPU '), usage.cpu),
				h.span.class('deploy-value').children(h.span.class('deploy-hidden').children('RAM '), usage.memory)
			]
	const label = [
		h.span.class('deploy-name').children(
			h.span.class('split-name').children(app.title),
			...Option.toArray(
				Option.map(app.badge, found =>
					// A word or two beside the name, and the whole of it for VoiceOver and a hover.
					h.span
						.class('deploy-badge')
						.attrs({'data-tone': found.tone, title: found.label})
						.children(
							Icon(h, found.symbol, 15),
							h.span.attr('aria-hidden', 'true').children(found.text),
							h.span.class('deploy-hidden').children(found.label)
						)
				)
			)
		),
		...cells
	]
	return h.div
		.key(app.id)
		.class('split-row deploy-row')
		.attrs({'data-active': open.active, role: 'listitem'})
		.children(opener(h, open, label))
}

// The list: the machine's CPU over the range, its RAM and disks, then every service with its CPU and RAM in the moment a tap chose.
export function home(h: WebHost, screen: DeployScreen, directory: Directory) {
	const sections = Array.groupBy(screen.list, app => app.section)
	function rows(picked: Picked) {
		const found = Option.map(directory.board, board => ({board, ...momentOf(board, picked)}))
		const moment = Option.flatMap(found, entry => entry.moment)
		const name = Option.match(screen.machine, {
			onNone: Function.constant('CPU'),
			onSome: machine => `CPU · ${machine.name}`
		})
		return [
			...Option.toArray(
				Option.map(found, entry =>
					h.div
						.key('summary')
						.class('summary-plot')
						.children(
							h.div.children(
								h.strong.children(
									shown(
										Option.flatMap(entry.moment, read => read.cpu),
										cpuLabel
									)
								),
								h.small.children(
									Option.match(picked.at, {
										onNone: () => name,
										onSome: at => `${name} · ${momentLabel(entry.board, screen.historyRange, at)}`
									})
								)
							),
							chartCell(h, {
								chart: boardChart(entry.board, screen, picked, {
									format: cpuLabel,
									height: '52px',
									label: 'Machine CPU',
									up: cpuBarsOf(entry.board, HUE)
								}),
								total: Option.none()
							})
						)
				)
			),
			noticeSection(h, screen, 'history', screen.historyNotice),
			// The machine's RAM and disks as two meters, which open the machine's page.
			...Option.toArray(
				Option.map(screen.machine, machine => {
					const open = opening(screen, MACHINE)
					const readings = metersOf(machine, moment)
					const content = Array.map(readings, meter =>
						h.span
							.key(meter.label)
							.class('deploy-meter')
							.attr('data-tone', meter.warning ? 'warning' : undefined)
							.style({'--fill': `${Number.round(meter.fraction * 100, 1)}%`})
							.children(
								h.span.children(meter.label),
								h.strong.children(meter.warning && Icon(h, 'internaldrive', 14), meter.value),
								h.i.attr('aria-hidden', 'true')
							)
					)
					return h.div
						.key('machine')
						.class('split-row deploy-meters')
						.attr('data-active', open.active)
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
			),
			...Array.map(SECTIONS, title => {
				const apps = sections[title] ?? []
				return (
					Array.isReadonlyArrayNonEmpty(apps) &&
					h.div
						.key(title)
						.class('deploy-table')
						.children(
							h.div
								.class('deploy-head')
								.children(
									h.h2.children(title),
									...(title === 'Jobs'
										? [h.span.attrs({'aria-hidden': 'true', 'data-wide': ''}).children('Next run')]
										: [
												h.span.attr('aria-hidden', 'true').children('CPU'),
												h.span.attr('aria-hidden', 'true').children('RAM')
											])
								),
							h.div
								.attrs({'aria-label': title, role: 'list'})
								.children(Array.map(apps, app => serviceRow(h, screen, app, moment)))
						)
				)
			})
		]
	}
	return Option.match(directory.board, {
		onNone: () => list(h, {key: 'home', rows: rows({at: Option.none(), watch: undefined})}),
		onSome: board => picking(h, 'home', screen, board, picked => list(h, {key: 'home', rows: rows(picked)}))
	})
}
