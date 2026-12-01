import {Boolean, Function, Option, Predicate} from 'effect'

import type {Components} from '@deslop/components/components'
import type {PaneLeaf, PaneRead, Press, SheetOptions, ToolbarAction, ToolbarOptions} from '@deslop/components/model'
import {workspace} from '@deslop/components/shell'
import {timeFrameMenu} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {exposeSheetOptions} from '#exposures/view.ts'
import {artwork} from '#inventory/artwork.gen.ts'
import {actionSheet, appHeading, appRows, listRows} from '#inventory/view.ts'
import {overview, workerTiles} from '#machine/view.ts'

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

function detailRead(screen: DeployScreen) {
	if (screen.historyStatus?.retry === true) {
		return {retry: screen.retry, state: 'stale', text: screen.historyStatus.text} satisfies PaneRead
	}
	return {state: 'ready'} satisfies PaneRead
}

function detailPane<H, C, S>(host: H, screen: DeployScreen, ui: DeployUi<H, C, S>, range: ToolbarAction) {
	const heading = Option.match(Option.fromUndefinedOr(screen.detail), {
		onNone: () => ({
			leading: ui.chip(host, {size: 56, symbol: 'cpu'}),
			title:
				screen.machine?.name ??
				Boolean.match(screen.machineSelected, {onFalse: Function.constant('App'), onTrue: Function.constant('Machine')})
		}),
		onSome: app => appHeading(host, ui, app)
	})
	const toolbar = {actions: [{...range, repeatsList: true}, ...screen.actions], choose: screen.choose}
	const read = listRead(screen)
	if (read.state === 'loading' || read.state === 'failed') {
		if (screen.selection.id === undefined) return undefined
		return {heading, state: read, toolbar: {...toolbar, actions: [{...range, repeatsList: true}]}}
	}
	return {
		content: Option.match(Option.fromUndefinedOr(screen.detail), {
			onNone: () => overview(host, screen, ui),
			onSome: app => appRows(host, screen, app, ui)
		}),
		heading,
		state: detailRead(screen),
		toolbar
	}
}

function sheet<H, C, S>(host: H, screen: DeployScreen, ui: DeployUi<H, C, S>) {
	if (screen.dialog === undefined) return undefined
	const common = {
		dismiss: screen.dismiss,
		label: screen.dialog.label,
		open: true,
		pending: screen.dialog.pending,
		toolbar: {actions: screen.dialog.toolbar, choose: screen.choose}
	} satisfies SheetCommon<C>
	if (Predicate.isTagged(screen.dialog, 'Expose')) return exposeSheetOptions(host, screen, ui, screen.dialog, common)
	return actionSheet(host, screen, ui, screen.dialog, common)
}

function toolbarOf(screen: DeployScreen, range: ToolbarAction) {
	if (screen.signOutAccount === undefined) return {actions: [range], choose: screen.choose}
	const signOut = screen.accountSignOut
	return {
		actions: [
			{
				id: 'options',
				label: 'Deploy controls',
				menu: [
					...Boolean.match(Predicate.isString(screen.signOutAccount), {
						onFalse: () => [],
						onTrue: () => [{disabled: true, id: 'account', label: `@${screen.signOutAccount}`}]
					}),
					{disabled: signOut.pending, id: 'sign-out', label: 'Sign out', symbol: 'rectangle.portrait.and.arrow.right'}
				],
				symbol: 'ellipsis'
			},
			range
		],
		choose: (el, event, idOf) =>
			signOut.press(screen.choose(el, event, idOf), event, payload => idOf(payload) === 'sign-out')
	} satisfies ToolbarOptions
}

export function Workspace<H, C, S>(host: H, screen: DeployScreen, ui: DeployUi<H, C, S>) {
	const range = {
		id: 'range',
		label: `Range: ${screen.range}`,
		menu: timeFrameMenu(screen.range, Function.identity),
		symbol: 'clock'
	} satisfies ToolbarAction
	return workspace(host, ui, screen, {
		detail: detailPane(host, screen, ui, range),
		list: {
			leading: ui.image(host, {pixel: true, size: 28, source: artwork.deploy}),
			rows: (active, _wide, roomy) => listRows(host, screen, active, roomy, ui),
			state: listRead(screen),
			title: 'Deploy',
			toolbar: toolbarOf(screen, range),
			top: workerTiles(host, screen, ui)
		},
		resizeList: {detailMinimum: 320, label: 'Resize Deploy list', minimum: 248},
		sheet: sheet(host, screen, ui)
	})
}
