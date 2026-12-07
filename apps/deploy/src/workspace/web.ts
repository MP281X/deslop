import {Array, Effect, Function, Number, Option, Predicate, Queue, Stream, String, pipe} from 'effect'

import {Mount} from 'effect/ui'

import type {PaneRead} from '@deslop/components/model'
import {ListFilter} from '@deslop/components/native/list-filter'
import {workspace} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {ListDetail} from '@deslop/components/web/list-detail'
import {MachineTable} from '@deslop/components/web/tables'

import type {DeployScreen} from '#app'

import {listRead} from './screen.ts'

import {tracesSite} from '#app-detail/screen.ts'
import {Site, appHeading, appRows} from '#app-detail/web.ts'
import {exposeSheetOptions} from '#exposures/web.ts'
import {artwork} from '#inventory/artwork.gen.ts'
import {filteredInventory} from '#inventory/screen.ts'
import {actionSheet, listRows} from '#inventory/web.ts'
import type {SheetCommon, WebHost, WebUi} from '#inventory/web.ts'
import {DeployHeader, DeployHome, accountToolbar, machineRows} from '#machine/web.ts'
import {machineCharts} from '#metrics/web.ts'
import {ProcessPoint, WebProcessHistory} from '#process-history/web.ts'

const Pointer = Mount.makeStream('DeployProcessPointer', {}, (node: unknown) =>
	Stream.callback<typeof ProcessPoint.Type>(out =>
		Effect.acquireRelease(
			Effect.sync(() => {
				if (!(node instanceof HTMLElement)) throw new TypeError('Expected an HTML chart')
				const plot = node
				function move(event: PointerEvent) {
					if (!event.isPrimary) return
					const rect = plot.getBoundingClientRect()
					if (rect.width <= 0) return
					Queue.offerUnsafe(out, ProcessPoint.Point({fraction: (event.clientX - rect.left) / rect.width}))
				}
				function key(event: KeyboardEvent) {
					if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') {
						return
					}
					event.preventDefault()
					const value =
						Option.getOrElse(Number.parse(plot.getAttribute('aria-valuenow') ?? ''), Function.constant(100)) / 100
					if (event.key === 'Home') Queue.offerUnsafe(out, ProcessPoint.Point({fraction: 0}))
					else if (event.key === 'End') Queue.offerUnsafe(out, ProcessPoint.Point({fraction: 1}))
					else if (event.key === 'ArrowLeft') Queue.offerUnsafe(out, ProcessPoint.Point({fraction: value - 0.02}))
					else Queue.offerUnsafe(out, ProcessPoint.Point({fraction: value + 0.02}))
				}
				node.addEventListener('pointermove', move)
				node.addEventListener('pointerdown', move)
				node.addEventListener('keydown', key)
				return () => {
					node.removeEventListener('pointermove', move)
					node.removeEventListener('pointerdown', move)
					node.removeEventListener('keydown', key)
				}
			}),
			close => Effect.sync(close)
		)
	)
)

const drawing: WebUi = {
	...webComponents<never>({hue: hues.deploy}),
	processHistory: (h, options) => WebProcessHistory(h, options, Pointer({})),
	site: Site
}

// The page: the home, or the inventory beside its detail under the same hard header.
export function DeployPage(h: WebHost, screen: DeployScreen) {
	const read = listRead(screen)
	const heading = Option.match(Option.fromUndefinedOr(screen.detail), {
		onNone: () => ({
			leading: drawing.chip(h, {size: 56, symbol: 'cpu'}),
			title: Option.match(screen.machine, {
				onNone: () => (screen.machineSelected ? 'Machine' : 'App'),
				onSome: machine => machine.name
			})
		}),
		onSome: app => appHeading(h, drawing, app)
	})
	const toolbar = {
		actions: Array.flatMap(screen.actions, action => {
			if (action.menu === undefined) return [action]
			return pipe(
				action.menu,
				Array.filter(item => !String.startsWith(item.label, 'Reach: ')),
				Array.match({onEmpty: Array.empty<typeof action>, onNonEmpty: menu => [{...action, menu}]})
			)
		}),
		choose: screen.choose
	}
	const unread = Option.isNone(screen.selection.id)
		? undefined
		: {heading, state: read, toolbar: {...toolbar, actions: []}}
	const cpu = Option.match(screen.machine, {onNone: Function.constant('—'), onSome: machine => machine.cpu})
	const memory = Option.match(screen.machine, {onNone: Function.constant('—'), onSome: machine => machine.usedMemory})
	const disk = Option.match(screen.machine, {onNone: Function.constant('—'), onSome: machine => machine.usedDisk})
	const figures = [
		{label: 'CPU', value: cpu},
		{label: 'RAM', value: memory},
		{label: 'Disk', value: disk}
	]

	return h.div.class('design-log-workspace', screen.detail?.charted === true && 'design-compact-workspace').children(
		workspace(
			h,
			{
				...drawing,
				listDetail: (host, options) => {
					// Without an app chosen or the list asked for, the home is the machine and the services busy in the range.
					if (Option.isNone(screen.selection.id) && !screen.listed) return DeployHome(host, screen)
					return ListFilter(host, {
						key: 'inventory-filter',
						view: filter => {
							const inventory = filteredInventory(screen, filter)
							const traces = Option.flatMap(Option.fromUndefinedOr(screen.detail), app => tracesSite(app, screen.range))
							return ListDetail<never, never>(host, {
								...options,
								detailBarEnd: Option.getOrUndefined(Option.map(traces, site => Site(host, site))),
								header: cells => DeployHeader(host, screen, figures, {home: false}, cells),
								headingInBar: true,
								keepListBodyVisible: screen.detail === undefined,
								list: {
									...options.list,
									rows: (active, _wide, roomy) => listRows(host, inventory, active, {roomy}, drawing)
								},
								search: {...filter, label: 'Search inventory'},
								workspaceBar: screen.detail?.charted === true
							})
						}
					})
				}
			},
			screen,
			{
				detail:
					read.state === 'loading' || read.state === 'failed'
						? unread
						: {
								content: Option.match(Option.fromUndefinedOr(screen.detail), {
									onNone: () => machineRows(h, screen, drawing),
									onSome: app => appRows(h, screen, app, drawing)
								}),
								heading,
								state: pipe(
									Option.fromUndefinedOr(screen.historyStatus),
									Option.filter(status => status.retry),
									Option.match({
										onNone: () => ({state: 'ready'}) satisfies PaneRead,
										onSome: status => ({retry: screen.retry, state: 'stale', text: status.text}) satisfies PaneRead
									})
								),
								toolbar
							},
				list: {
					leading: drawing.image(h, {pixel: true, size: 28, source: artwork.deploy}),
					rows: Array.empty<never>,
					state: read,
					title: 'Deploy',
					toolbar: accountToolbar(screen),
					top:
						screen.detail?.charted === true
							? undefined
							: MachineTable(
									h,
									machineCharts(h, screen, drawing),
									[
										{label: 'CPU', value: cpu},
										{label: 'Memory', value: memory},
										{label: 'Disk', value: disk}
									],
									screen.range
								)
				},
				resizeList: {detailMinimum: 320, label: 'Resize Deploy list', minimum: 248},
				sheet: Option.getOrUndefined(
					Option.map(Option.fromUndefinedOr(screen.dialog), dialog => {
						const common = {
							dismiss: screen.dismiss,
							label: dialog.label,
							open: dialog.open,
							pending: dialog.pending,
							toolbar: {actions: dialog.toolbar, choose: screen.choose}
						} satisfies SheetCommon
						if (Predicate.isTagged(dialog, 'Expose')) {
							return exposeSheetOptions(h, screen, drawing, dialog, {
								...common,
								toolbar: {...common.toolbar, actions: Array.filter(dialog.toolbar, action => action.id !== 'reach')}
							})
						}
						return actionSheet(h, drawing, dialog, common)
					})
				)
			},
			Option.some(DeployHeader(h, screen, figures, {home: false}))
		)
	)
}
