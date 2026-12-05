import {Array, Boolean, Effect, Function, Number, Option, Predicate, Queue, Stream, String, pipe} from 'effect'

import {Mount} from 'effect/ui'

import type {PaletteAction, PaneRead, ToolbarOptions} from '@deslop/components/model'
import {ListFilter} from '@deslop/components/native/list-filter'
import {workspace} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {ListDetail} from '@deslop/components/web'
import {MachineTable, webComponents} from '@deslop/components/web/components'
import {HardFrame} from '@deslop/components/web/header'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {Message, listRead} from './screen.ts'

import {splitAction, tracesSite} from '#app-detail/screen.ts'
import {Site, appHeading, appRows} from '#app-detail/web.ts'
import {exposeSheetOptions} from '#exposures/web.ts'
import {artwork} from '#inventory/artwork.gen.ts'
import {filteredInventory} from '#inventory/screen.ts'
import {actionSheet, listRows} from '#inventory/web.ts'
import type {SheetCommon, WebHost, WebUi} from '#inventory/web.ts'
import {DeployHeader, DeployHome, machineRows} from '#machine/web.ts'
import {machineCharts} from '#metrics/web.ts'
import {ProcessPoint, WebProcessHistory} from '#process-history/web.ts'

const WatchLogPane = Mount.makeStream('DeployLogPane', {args: {}}, () => {
	const wide = matchMedia('(min-width: 3000px)')
	function visibility() {
		return Message.LogPane({visible: wide.matches && !document.hidden})
	}
	return pipe(
		Stream.fromEventListener(wide, 'change'),
		Stream.merge(Stream.fromEventListener(document, 'visibilitychange')),
		Stream.map(visibility),
		changes => Stream.concat(Stream.fromEffect(Effect.sync(visibility)), changes)
	)
})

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

function keyboardToolbar(service: string, toolbar?: ToolbarOptions) {
	if (toolbar === undefined) return undefined
	return {
		...toolbar,
		actions: Array.map(toolbar.actions, action => {
			const target = splitAction(action.id)
			if (target.action !== 'logs' || target.id !== service) return action
			return {...action, palette: true}
		})
	}
}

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
			title:
				screen.machine?.name ??
				Boolean.match(screen.machineSelected, {onFalse: Function.constant('App'), onTrue: Function.constant('Machine')})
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
	const cpu = screen.machine?.cpu ?? '—'
	const memory = screen.machine?.usedMemory ?? '—'
	const disk = screen.machine?.usedDisk ?? '—'
	const figures = [
		{label: 'CPU', value: cpu},
		{label: 'RAM', value: memory},
		{label: 'Disk', value: disk}
	]
	const ranges = Array.map(
		TimeFrame.literals,
		frame =>
			({
				id: `range:${frame}`,
				label: `Range: ${frame}`,
				press: (element, event) => screen.choose(element, event, Function.constant(frame))
			}) satisfies PaletteAction
	)

	return screen
		.watchLogPane(
			h.div.class('design-log-workspace', screen.detail?.charted === true && 'design-compact-workspace'),
			WatchLogPane({})
		)
		.children(
			workspace(
				h,
				{
					...drawing,
					listDetail: (host, options) => {
						// Without an app chosen or the list asked for, the home is the machine and the services busy in the range.
						if (screen.selection.id === undefined && !screen.listed) return DeployHome(host, screen)
						return ListFilter(host, {
							key: 'inventory-filter',
							view: filter => {
								const inventory = filteredInventory(screen, filter)
								const services = Array.filter(inventory.list, app => app.item.kind === 'service' && !app.job)
								const selected = Option.getOrUndefined(Array.findFirst(services, app => app.id === screen.selection.id))
								const traces = Option.flatMap(Option.fromUndefinedOr(screen.detail), app =>
									tracesSite(app, screen.range)
								)
								const detail = Option.getOrUndefined(
									Option.map(Option.fromUndefinedOr(options.detail), panel => {
										if (selected === undefined) return panel
										return {
											...panel,
											commands: Option.toArray(
												Option.map(
													traces,
													site =>
														({
															id: `traces:${selected.id}`,
															label: site.label,
															press: (element, event) => screen.openUrl(element, event, site.url)
														}) satisfies PaletteAction
												)
											),
											toolbar: keyboardToolbar(selected.id, panel.toolbar)
										}
									})
								)
								return HardFrame(
									host,
									DeployHeader(host, screen, figures, false),
									ListDetail<never, never>(host, {
										...options,
										detail,
										detailBarEnd: Option.getOrUndefined(Option.map(traces, site => Site(host, site))),
										headingInBar: true,
										keepListBodyVisible: screen.detail === undefined,
										list: {
											...options.list,
											commands: [
												...Array.map(
													services,
													app =>
														({
															id: `service:${app.id}`,
															label: app.title,
															press: (element, event) => screen.selection.select(element, event, app.id)
														}) satisfies PaletteAction
												),
												...ranges
											],
											rows: (active, _wide, roomy) => listRows(host, inventory, active, roomy, drawing),
											toolbar: Option.match(Option.fromUndefinedOr(selected), {
												onNone: () => options.list.toolbar,
												onSome: app => keyboardToolbar(app.id, options.list.toolbar)
											})
										},
										search: {...filter, label: 'Search inventory'},
										workspaceBar: screen.detail?.charted === true
									})
								)
							}
						})
					}
				},
				screen,
				{
					detail: Boolean.match(read.state === 'loading' || read.state === 'failed', {
						onFalse: () => ({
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
						}),
						onTrue: () => {
							if (screen.selection.id === undefined) return undefined
							return {heading, state: read, toolbar: {...toolbar, actions: []}}
						}
					}),
					list: {
						leading: drawing.image(h, {pixel: true, size: 28, source: artwork.deploy}),
						rows: Array.empty<never>,
						state: read,
						title: 'Deploy',
						toolbar: Option.match(Option.fromUndefinedOr(screen.signOutAccount), {
							onNone: () => ({actions: [], choose: screen.choose}),
							onSome: account => {
								const signOut = screen.accountSignOut
								return {
									actions: [
										{
											id: 'options',
											label: 'Deploy controls',
											menu: [
												...Boolean.match(Predicate.isString(account), {
													onFalse: () => [],
													onTrue: () => [{disabled: true, id: 'account', label: `@${account}`}]
												}),
												{
													disabled: signOut.pending,
													id: 'sign-out',
													label: 'Sign out',
													symbol: 'rectangle.portrait.and.arrow.right'
												}
											],
											symbol: 'ellipsis'
										}
									],
									choose: (el, event, idOf) =>
										signOut.press(screen.choose(el, event, idOf), event, payload => idOf(payload) === 'sign-out')
								} satisfies ToolbarOptions
							}
						}),
						top: Boolean.match(screen.detail?.charted === true, {
							onFalse: () =>
								MachineTable(
									h,
									machineCharts(h, screen, drawing),
									[
										{label: 'CPU', value: cpu},
										{label: 'Memory', value: memory},
										{label: 'Disk', value: disk}
									],
									screen.range
								),
							onTrue: Function.constUndefined
						})
					},
					resizeList: {detailMinimum: 320, label: 'Resize Deploy list', minimum: 248},
					sheet: Option.getOrUndefined(
						Option.map(Option.fromUndefinedOr(screen.dialog), dialog => {
							const common = {
								dismiss: screen.dismiss,
								label: dialog.label,
								open: true,
								pending: dialog.pending,
								toolbar: {actions: dialog.toolbar, choose: screen.choose}
							} satisfies SheetCommon
							if (Predicate.isTagged(dialog, 'Expose')) return exposeSheetOptions(h, screen, drawing, dialog, common)
							return actionSheet(h, screen, drawing, dialog, common)
						})
					)
				}
			),
			screen.tail !== undefined &&
				h.aside
					.class('design-log-tail')
					.attr('aria-label', screen.tail.label)
					.children(h.h2.children('Logs'), drawing.logs(h, screen.tail.text))
		)
}
