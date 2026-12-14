import {Array, Option, Struct} from 'effect'

import type {View} from 'effect/ui'

import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {visuallyHidden} from '@deslop/components/web/styles'

import type {DeployScreen} from '#app'

import type {ItemId} from '#inventory/contract.ts'
import {MACHINE_MARK} from '#inventory/screen.ts'
import type {Mark} from '#inventory/screen.ts'
import {figureCell, markView} from '#inventory/web.ts'
import type {UsageFigures} from '#machine/screen.ts'
import {MACHINE} from '#machine/screen.ts'
import {noticeSection, opening} from '#machine/web.ts'

type App = DeployScreen['list'][number]

// A row: its mark and name with any state, then its mean CPU and RAM, or when a job runs next across both.
function usageRow(
	h: WebHost,
	screen: DeployScreen,
	options: {
		readonly id: ItemId
		readonly mark: Mark
		readonly name: string
		readonly next: Option.Option<string>
		readonly status: View.Input<never>
		readonly usage: UsageFigures
	}
) {
	const open = opening(screen, options.id)
	return Row.Root(h, {key: options.id})
		.class('deploy-row')
		.attr('data-default', options.id === MACHINE && Option.isNone(screen.selection.id) ? '' : undefined)
		.children(
			Row.Content(h, {current: open.active, target: open.link})
				.class('deploy-cells')
				.children(
					h.span
						.class('deploy-name')
						.children(markView(h, options.mark), Row.Title(h, {text: options.name}), options.status),
					...Option.match(options.next, {
						onNone: () => [
							figureCell(h, 'CPU', options.usage.cpu, 'percent'),
							figureCell(h, 'RAM', options.usage.memory, 'memory')
						],
						onSome: next => [h.span.class('deploy-next').children(next)]
					})
				)
		)
}

function appRow(h: WebHost, screen: DeployScreen, app: App, options: {readonly quietStop: boolean}) {
	return usageRow(h, screen, {
		id: app.id,
		mark: app.mark,
		name: app.title,
		next: Option.liftPredicate(app.next, () => app.job),
		// A state only when it is not normal: a symbol and a word or two, the whole of it for VoiceOver and a hover.
		status: Option.match(app.badge, {
			onNone: () =>
				app.stopped &&
				!options.quietStop &&
				Row.Status(h)
					.class('deploy-status')
					.children(Icon(h, 'stop', 14), 'Stopped'),
			onSome: found =>
				Row.Status(h, {tone: found.tone === 'quiet' ? undefined : found.tone})
					.class('deploy-status')
					.attr('title', found.label)
					.children(
						Icon(h, found.symbol, 14),
						h.span.attr('aria-hidden', 'true').children(found.text),
						h.span.style(visuallyHidden).children(found.label)
					)
		}),
		usage: app.usage
	})
}

// A group that folds: its count and the one thing worth knowing beside its name; open, exactly that many rows.
function disclosure(
	h: WebHost,
	options: {
		readonly key: string
		readonly note: View.Input<never>
		readonly open: boolean
		readonly rows: View.Input<never>
		readonly title: string
		readonly total: number
	}
) {
	return h.details
		.key(options.key)
		.class('deploy-fold')
		.attr('open', options.open ? '' : undefined)
		.children(
			h.summary.children(
				h.span.class('deploy-chevron').children(Icon(h, 'chevron.right', 12)),
				h.span.children(options.title),
				h.span.class('deploy-count').children(`${options.total}`),
				h.span.class('deploy-note').children(options.note)
			),
			h.div.attrs({'aria-label': options.title, role: 'list'}).children(options.rows)
		)
}

// The list: the machine, then every service and app with its mean CPU and RAM over the range, then containers and jobs folded.
export function home(h: WebHost, screen: DeployScreen) {
	const groups = Array.groupBy(screen.list, Struct.get('section'))
	const containers = groups['Containers'] ?? []
	const jobs = groups['Jobs'] ?? []
	const allStopped = Array.isReadonlyArrayNonEmpty(containers) && Array.every(containers, Struct.get('stopped'))
	function chosen(apps: readonly App[]) {
		return Array.some(apps, app => Option.contains(screen.selection.id, app.id))
	}
	return list(h, {
		key: 'home',
		rows: [
			h.div
				.key('head')
				.class('deploy-head')
				.attr('aria-hidden', 'true')
				.children(h.span.children(screen.meanLabel), h.span.children('CPU'), h.span.children('RAM')),
			...Option.toArray(
				Option.map(screen.machine, machine =>
					h.div
						.key('machine')
						.attrs({'aria-label': screen.meanLabel, role: 'list'})
						.children(
							usageRow(h, screen, {
								id: MACHINE,
								mark: MACHINE_MARK,
								name: machine.name,
								next: Option.none(),
								status: undefined,
								usage: machine.usage
							})
						)
				)
			),
			noticeSection(h, screen, 'history', screen.historyNotice),
			// Groups always shown, then the two that fold: they hold many rows and rarely the one sought.
			...Array.map(['Services', 'Apps', 'Previews'] as const, title => {
				const apps = groups[title] ?? []
				return (
					Array.isReadonlyArrayNonEmpty(apps) &&
					section(
						h,
						title,
						title,
						Array.map(apps, app => appRow(h, screen, app, {quietStop: false}))
					)
				)
			}),
			Array.isReadonlyArrayNonEmpty(containers) &&
				disclosure(h, {
					key: 'containers',
					note:
						allStopped &&
						Row.Status(h)
							.class('deploy-status')
							.children(Icon(h, 'stop', 14), 'All stopped'),
					open: chosen(containers),
					rows: Array.map(containers, app => appRow(h, screen, app, {quietStop: allStopped})),
					title: 'Containers',
					total: containers.length
				}),
			Array.isReadonlyArrayNonEmpty(jobs) &&
				disclosure(h, {
					key: 'jobs',
					note: Option.getOrUndefined(
						Option.map(screen.nextJob, job =>
							h.span.children('Next ', h.span.class('deploy-mono').children(job.name), ` at ${job.at}`)
						)
					),
					open: chosen(jobs),
					rows: Array.map(jobs, app => appRow(h, screen, app, {quietStop: true})),
					title: 'Jobs',
					total: jobs.length
				})
		]
	})
}
