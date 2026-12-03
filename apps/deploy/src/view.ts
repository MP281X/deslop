import {Array, Boolean, String, Function, Option, Predicate, pipe} from 'effect'

import type {Components} from '@deslop/components/components'
import type {
	PaneLeaf,
	PaneRead,
	Press,
	SheetOptions,
	ToolbarMenuItem,
	ToolbarAction,
	ToolbarOptions
} from '@deslop/components/model'
import {workspace} from '@deslop/components/shell'
import {TimeFrame, timeFrameMenu} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {exposeSheetOptions} from '#exposures/view.ts'
import {artwork} from '#inventory/artwork.gen.ts'
import {actionSheet, appHeading, appRows, listRows} from '#inventory/view.ts'
import {machineCharts, overview, workerTiles} from '#machine/view.ts'
import type {MachineHistoryOptions} from '#machine/view.ts'
import type {ProcessHistoryOptions} from '#processes/screen.ts'

export type SiteRow = NonNullable<DeployScreen['detail']>['exposures'][number]
export type SheetCommon<C> = {
	readonly dismiss: DeployScreen['dismiss']
	readonly label: string
	readonly open: true
	readonly pending: boolean
	readonly toolbar: SheetOptions<C>['toolbar']
}

// The one piece the hosts draw differently: the web links out, the iPhone presses.
export type DeployUi<H, C, S> = Components<H, C, S> & {
	machineHistory?: (host: H, options: MachineHistoryOptions) => PaneLeaf<C>
	processHistory?: (host: H, options: ProcessHistoryOptions) => PaneLeaf<C>
	rangeControl?: (host: H) => PaneLeaf<C>
	machineTable?: (
		host: H,
		charts: readonly PaneLeaf<C>[],
		figures: readonly {label: string; value: string}[],
		range: string
	) => PaneLeaf<C>
	processTable?: (
		host: H,
		rows: readonly {
			id: string
			depth?: number
			title: string
			line: string
			memory: string
			cpu: string
			trend: PaneLeaf<C>
		}[]
	) => PaneLeaf<C>
	factStrip?: (
		host: H,
		facts: readonly {label: string; value: string}[],
		items: readonly ToolbarMenuItem[],
		choose: ToolbarOptions['choose']
	) => PaneLeaf<C>
	detailStatus?: true
	site: (host: H, site: SiteRow, open: (url: string) => Press) => PaneLeaf<C>
}

function listRead(screen: DeployScreen) {
	if (screen.loading) return {state: 'loading'} satisfies PaneRead
	if (screen.listStatus === undefined) return {state: 'ready'} satisfies PaneRead
	return {
		retry: screen.retry,
		state: Boolean.match(screen.inventoryFailed, {
			onFalse: Function.constant('stale'),
			onTrue: Function.constant('failed')
		}),
		text: screen.listStatus
	} satisfies PaneRead
}

export function Workspace<H, C, S>(host: H, screen: DeployScreen, ui: DeployUi<H, C, S>) {
	const range = {
		id: 'range',
		label: `Range: ${screen.range}`,
		menu: timeFrameMenu(screen.range, Function.identity),
		symbol: 'clock'
	} satisfies ToolbarAction
	const heading = Option.match(Option.fromUndefinedOr(screen.detail), {
		onNone: () => ({
			leading: ui.chip(host, {size: 56, symbol: 'cpu'}),
			title:
				screen.machine?.name ??
				Boolean.match(screen.machineSelected, {onFalse: Function.constant('App'), onTrue: Function.constant('Machine')})
		}),
		onSome: app => appHeading(host, ui, app)
	})
	const rangeActions = Boolean.match(ui.rangeControl === undefined, {
		onFalse: Array.empty<ToolbarAction>,
		onTrue: () => [range]
	})
	const nativeMachine = screen.machineSelected && ui.machineHistory !== undefined
	const processView = screen.detail?.charted === true && ui.processHistory !== undefined
	const detailRanges = Boolean.match(nativeMachine || (processView && ui.rangeControl !== undefined), {
		onFalse: () =>
			Array.map(rangeActions, item => ({...item, repeatsList: processView || ui.machineTable === undefined})),
		onTrue: () =>
			Array.map(TimeFrame.literals, frame => ({
				id: frame,
				label: frame,
				nativeText: frame,
				selected: frame === screen.range
			}))
	})
	const toolbar = {
		actions: [
			...detailRanges,
			...Array.flatMap(screen.actions, action => {
				if (ui.factStrip === undefined || action.menu === undefined) return [action]
				return pipe(
					action.menu,
					Array.filter(item => !String.startsWith(item.label, 'Reach: ')),
					Array.match({onEmpty: Array.empty<ToolbarAction>, onNonEmpty: menu => [{...action, menu}]})
				)
			})
		],
		choose: screen.choose
	}

	const read = listRead(screen)

	return workspace(host, ui, screen, {
		detail: Boolean.match(read.state === 'loading' || read.state === 'failed', {
			onFalse: () => ({
				content: Option.match(Option.fromUndefinedOr(screen.detail), {
					onNone: () => overview(host, screen, ui),
					onSome: app => appRows(host, screen, app, ui)
				}),
				heading: Boolean.match(nativeMachine && screen.machine?.history !== undefined, {
					onFalse: () => heading,
					onTrue: Function.constUndefined
				}),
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
				return {heading, state: read, toolbar: {...toolbar, actions: detailRanges}}
			}
		}),
		list: {
			leading: ui.image(host, {pixel: true, size: 28, source: artwork.deploy}),
			rows: (active, _wide, roomy) => listRows(host, screen, active, roomy, ui),
			state: listRead(screen),
			title: 'Deploy',
			toolbar: Option.match(Option.fromUndefinedOr(screen.signOutAccount), {
				onNone: () => ({actions: rangeActions, choose: screen.choose}),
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
								symbol: Boolean.match(ui.rangeControl === undefined, {
									onFalse: Function.constant('line.3.horizontal.decrease'),
									onTrue: Function.constant('ellipsis')
								})
							},
							...rangeActions
						],
						choose: (el, event, idOf) =>
							signOut.press(screen.choose(el, event, idOf), event, payload => idOf(payload) === 'sign-out')
					} satisfies ToolbarOptions
				}
			}),
			top: Option.match(Option.fromUndefinedOr(ui.machineTable), {
				onNone: () => workerTiles(host, screen, ui),
				onSome: table => {
					if (processView) return undefined
					return table(
						host,
						machineCharts(host, screen, ui),
						[
							{label: 'CPU', value: screen.machine?.cpu ?? '—'},
							{label: 'Memory', value: screen.machine?.memory ?? '—'},
							{label: 'Disk', value: screen.machine?.disk ?? '—'}
						],
						screen.range
					)
				}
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
				} satisfies SheetCommon<C>
				if (Predicate.isTagged(dialog, 'Expose')) return exposeSheetOptions(host, screen, ui, dialog, common)
				return actionSheet(host, screen, ui, dialog, common)
			})
		)
	})
}
