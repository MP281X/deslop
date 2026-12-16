import {Array, Function, Number, Option, Predicate, Record, Struct, pipe} from 'effect'

import {percentOf} from '@deslop/components/format'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row, meter} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'

import {monitor} from './view.ts'

import {SECTIONS, cornerOf, recognizable, rowLabel} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {cover} from '#inventory/web.ts'
import {MACHINE, RESOURCE_SYMBOLS} from '#machine/screen.ts'
import type {Resource} from '#machine/screen.ts'
import {opening} from '#machine/web.ts'
import type {Directory} from '#machine/web.ts'
import {NO_USAGE, bytesLabel} from '#metrics/screen.ts'

export type App = DeployScreen['list'][number]
export type Machine = Option.Option.Value<DeployScreen['machine']>

// A meter of the hour's mean at one scale across every row: still reading, not read, or read.
function gauge(
	h: WebHost,
	label: Resource,
	value: Option.Option<number>,
	options: {readonly history: DeployScreen['history']; readonly whole: number}
) {
	const cpu = label === 'CPU'
	return h.span
		.class('deploy-gauge')
		.attr('title', label)
		.children(
			Icon(h, RESOURCE_SYMBOLS[label], 14),
			options.history === 'pending'
				? h.span.class('deploy-pending').attrs({'aria-label': `${label} reading`, role: 'img'})
				: pipe(
						value,
						Option.filter(() => options.whole > 0),
						Option.match({
							onNone: () => h.span.attrs({'aria-label': `${label} not read`, role: 'img'}).children('—'),
							onSome: found =>
								meter(h, found / options.whole, {
									label: `${label} ${cpu ? percentOf(found) : bytesLabel(found)}`,
									tone: cpu ? 'progress' : 'scheduled'
								})
						})
					)
		)
}

// One row of the list: the mark, which names our own apps by itself, its corner saying what needs a look; then the hour's CPU and RAM, or when a job runs.
function overviewRow(h: WebHost, screen: DeployScreen, directory: Directory, app: App) {
	const open = opening(screen, app.id)
	const shown = !recognizable(app.title, app.item)
	const usage = pipe(
		directory.means,
		Option.flatMap(found => Record.get(found.apps, itemOwner(app.item))),
		Option.getOrElse(Function.constant(NO_USAGE))
	)
	const memoryTotal = Option.getOrUndefined(screen.machine)?.memoryTotal ?? 0
	// A job says when it runs next, a port that it listens.
	const when = app.job ? app.next.text : app.status.text
	return Row.Root(h, {key: app.id})
		.class('deploy-row')
		.children(
			Row.Content(h, {current: open.active, label: rowLabel(app), target: open.link})
				.class('deploy-row-content')
				.attr('data-overview', '')
				.children(
					h.span.class('deploy-name').children(cover(h, app.item, cornerOf(app))),
					shown && Row.Title(h, {text: app.title}),
					...(app.job || app.item.kind === 'port'
						? [Row.Value(h, {text: when})]
						: [
								gauge(h, 'CPU', usage.cpu, {history: screen.history, whole: 100}),
								gauge(h, 'RAM', usage.memory, {history: screen.history, whole: memoryTotal})
							])
				)
		)
}

// The list: the machine, then each group of workloads, those that need a look first.
export function home(h: WebHost, screen: DeployScreen, directory: Directory) {
	const board = Option.getOrUndefined(directory.board)
	const host = Option.getOrUndefined(screen.machine)
	if (Predicate.isNotUndefined(board) && Predicate.isNotUndefined(host)) {
		const other = pipe(
			screen.list,
			Array.filter(app => app.job || app.item.kind === 'port'),
			Array.groupBy(Struct.get('section'))
		)
		return list(h, {
			key: 'home',
			rows: [
				monitor(h, screen, host, board),
				...Array.map(SECTIONS, title => {
					const rows = other[title] ?? []
					return (
						Array.isReadonlyArrayNonEmpty(rows) &&
						section(
							h,
							title,
							title,
							Array.map(rows, app => overviewRow(h, screen, directory, app))
						)
					)
				})
			]
		})
	}
	const groups = Array.groupBy(screen.list, Struct.get('section'))
	return list(h, {
		key: 'home',
		rows: [
			...Option.toArray(
				Option.map(screen.machine, (machine: Machine) => {
					const open = opening(screen, MACHINE)
					const usage = Option.match(directory.means, {
						onNone: Function.constant(NO_USAGE),
						onSome: Struct.get('machine')
					})
					return section(
						h,
						'machine',
						machine.name,
						Row.Root(h, {key: MACHINE})
							.class('deploy-row deploy-machine')
							.children(
								Row.Content(h, {current: screen.machineSelected, label: machine.name, target: open.link})
									.class('deploy-row-content')
									.attr('data-overview', '')
									.children(
										h.span.class('deploy-name').children(LogoTile(h, {symbol: 'server.rack'})),
										gauge(h, 'CPU', usage.cpu, {history: screen.history, whole: 100}),
										gauge(h, 'RAM', usage.memory, {history: screen.history, whole: Number.max(1, machine.memoryTotal)}),
										// Disk is what the disks hold now, as the machine's page says; the hour doesn't average it.
										gauge(h, 'Disk', machine.diskUsed, {history: screen.history, whole: machine.diskTotal})
									)
							),
						// How old the list is once it isn't live, at its first heading's end.
						{
							trailing: Option.getOrUndefined(
								Option.map(screen.age, age =>
									h.span
										.class('deploy-age')
										.attr('role', 'status')
										.children(Icon(h, 'clock', 12), age)
								)
							)
						}
					)
				})
			),
			...Array.map(SECTIONS, title => {
				const rows = groups[title] ?? []
				return (
					Array.isReadonlyArrayNonEmpty(rows) &&
					section(
						h,
						title,
						title,
						Array.map(rows, app => overviewRow(h, screen, directory, app))
					)
				)
			})
		]
	})
}
