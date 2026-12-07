import type {Native} from '@effect/ui-native'

import {Array, Option, Predicate, Schema, pipe} from 'effect'

import type {PaneRead, ToolbarActionOptions, ToolbarOptions} from '@deslop/components/model'
import {ListDetail} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {systemRow} from '@deslop/components/native/expo-ui'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {ListFilter} from '@deslop/components/native/list-filter'
import {systemText} from '@deslop/components/native/recycled'
import {pulling} from '@deslop/components/native/refresh'
import {Row} from '@deslop/components/native/swipe'
import {LogoTile} from '@deslop/components/native/tile'
import {workspace} from '@deslop/components/shell'
import type {Scheme} from '@deslop/components/styles'
import {hues, palettes} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {appHeading, appRows} from '#app-detail/iphone.ts'
import {exposeSheetOptions} from '#exposures/iphone.ts'
import {artwork} from '#inventory/artwork.gen.ts'
import {actionSheet, cover, inventoryRows} from '#inventory/iphone.ts'
import {filteredInventory} from '#inventory/screen.ts'
import {MachineChart, overview, workerTiles} from '#machine-history/iphone.ts'
import {DeployBoard} from '#machine/iphone.ts'
import type {PhoneLeaf, PhoneUi, SheetCommon} from '#metrics/iphone.ts'
import {NativeProcessHistory} from '#processes/iphone.ts'
import {listRead} from '#workspace/screen.ts'

export function IPhoneWorkspace(
	h: Native.H<never>,
	screen: DeployScreen,
	scheme: Scheme,
	system: ExpoUi,
	posture: {readonly fullyOpen: boolean}
) {
	const components = nativeComponents<never>({hue: hues.deploy, scheme, system})
	const drawing: PhoneUi = {
		...components,
		listDetail: (host, options) => {
			// Without an app chosen or the list asked for, the home is the machine and the services busy in the range.
			if (Option.isNone(screen.selection.id) && !screen.listed) return DeployBoard(host, {scheme, screen, system})
			return ListFilter(host, {
				key: 'inventory-filter',
				view: filter =>
					ListDetail(
						host,
						{
							...options,
							list: {
								...options.list,
								leading: undefined,
								rows: active =>
									inventoryRows(host, filteredInventory(screen, filter), drawing, {active, scheme, system}),
								top: undefined
							},
							search: {...filter, label: 'Search'}
						},
						scheme,
						{
							accent: palettes[scheme].accent.deploy,
							duo: true,
							// The inventory opens over the home from the rail's icon, which returns to it.
							...(screen.listed && {
								duoRail: {choose: screen.choose, icon: {id: 'services', label: 'Overview', source: artwork.deploy}}
							}),
							...((screen.machineSelected || (posture.fullyOpen && screen.detail?.charted === true)) && {
								duoArtwork: artwork.deploy
							}),
							hideInitialPlaceholder: screen.hideInitialPlaceholder,
							refresh: pulling(screen.pull, {busy: screen.pulling}),
							rememberDetailScroll: true,
							source: system
						}
					)
			})
		},
		machineHistory: (host, options) => MachineChart(host, options, scheme),
		processHistory: (host, options) => NativeProcessHistory(host, options, scheme, system),
		rangeControl: () =>
			screen
				.chooseNative(
					system
						.Picker<never>()
						.prop('label', 'Range')
						.prop('selection', screen.range)
						.prop('modifiers', [{$type: 'pickerStyle', style: 'segmented'}]),
					'selectionChange',
					event => {
						if (Predicate.hasProperty(event, 'selection') && Schema.is(TimeFrame)(event.selection)) {
							return Option.some(event.selection)
						}
						return Option.none()
					}
				)
				.children(
					system
						.Slot<never>()
						.prop('name', 'content')
						.children(
							Array.map(TimeFrame.literals, range =>
								systemText<never>(system, range, 'body').prop('modifiers', [{$type: 'tag', tag: range}])
							)
						)
				),
		row: (host, row) => {
			if (row.actions === undefined) return components.row(host, row)
			return systemRow(
				host,
				system,
				Row(host, row, palettes[scheme].accent.deploy, scheme, Option.some('menu'), Option.none()),
				row,
				{inList: false}
			).key(row.item.id)
		},
		site: (host, site, open) =>
			system
				.Stack<never>()
				.key(site.id)
				.prop('spacing', 6)
				.children(
					site.status !== undefined &&
						system
							.Image<never>()
							.prop('systemName', 'circle.fill')
							.prop('modifiers', [
								{$type: 'font', size: 7},
								{$type: 'foregroundStyle', style: {color: palettes[scheme][site.status], type: 'color'}}
							]),
					Option.match(Option.fromUndefinedOr(site.url), {
						onNone: () => systemText<never>(system, site.label, 'subheadline'),
						onSome: url => components.button(host, {label: site.label, press: open(url)})
					}),
					site.line !== undefined && systemText<never>(system, site.line, 'caption')
				),
		skeleton: host => (!screen.hideInitialPlaceholder || screen.interactiveHistory) && components.skeleton(host)
	}
	const phone = {...screen, selection: {...screen.selection, select: screen.selectNative}}
	const heading = Option.match(Option.fromUndefinedOr(phone.detail), {
		onNone: () => ({
			leading: LogoTile<never>(system, {scheme, symbol: 'cpu', tint: palettes[scheme].secondary}),
			title: Option.match(phone.machine, {
				onNone: () => (phone.machineSelected ? 'Machine' : 'App'),
				onSome: machine => machine.name
			})
		}),
		onSome: app => appHeading(app, cover(system, scheme, app.item))
	})
	const detailRanges = phone.machineSelected
		? Array.map(TimeFrame.literals, frame => ({
				id: frame,
				label: frame,
				nativeText: frame,
				selected: frame === phone.range
			}))
		: Array.empty<ToolbarActionOptions>()
	const toolbar = {actions: [...detailRanges, ...phone.actions], choose: phone.choose}
	const read = listRead(phone)
	// The machine's own history already titles its page.
	const detailHeading =
		phone.machineSelected && Option.exists(phone.machine, machine => Option.isSome(machine.history))
			? undefined
			: heading
	const unread = Option.isNone(phone.selection.id)
		? undefined
		: {heading, state: read, toolbar: {...toolbar, actions: detailRanges}}

	return workspace(
		h,
		drawing,
		phone,
		{
			detail:
				read.state === 'loading' || read.state === 'failed'
					? unread
					: {
							content: Option.match(Option.fromUndefinedOr(phone.detail), {
								onNone: () => overview(h, phone, drawing),
								onSome: app => appRows(h, phone, app, drawing, item => cover(system, scheme, item))
							}),
							heading: detailHeading,
							state: pipe(
								Option.fromUndefinedOr(phone.historyStatus),
								Option.filter(status => status.retry),
								Option.match({
									onNone: () => ({state: 'ready'}) satisfies PaneRead,
									onSome: status => ({retry: phone.retry, state: 'stale', text: status.text}) satisfies PaneRead
								})
							),
							toolbar
						},
			list: {
				leading: drawing.image(h, {pixel: true, size: 28, source: artwork.deploy}),
				rows: Array.empty<PhoneLeaf>,
				state: listRead(phone),
				title: 'Deploy',
				toolbar: Option.match(phone.signOutAccount, {
					onNone: () => ({actions: [], choose: phone.choose}),
					onSome: account => {
						const signOut = phone.accountSignOut
						return {
							actions: [
								{
									id: 'options',
									label: 'Deploy controls',
									menu: [
										...(Predicate.isString(account) ? [{disabled: true, id: 'account', label: `@${account}`}] : []),
										{
											disabled: signOut.pending,
											id: 'sign-out',
											label: 'Sign out',
											symbol: 'rectangle.portrait.and.arrow.right'
										}
									],
									symbol: 'line.3.horizontal.decrease'
								}
							],
							choose: (el, event, idOf) =>
								signOut.pressWhen(phone.choose(el, event, idOf), event, payload =>
									Option.contains(idOf(payload), 'sign-out')
								)
						} satisfies ToolbarOptions
					}
				}),
				top: workerTiles(h, phone, drawing)
			},
			resizeList: {detailMinimum: 320, label: 'Resize Deploy list', minimum: 248},
			sheet: Option.getOrUndefined(
				pipe(
					Option.fromUndefinedOr(phone.dialog),
					Option.filter(dialog => dialog.open),
					Option.map(dialog => {
						const common = {
							dismiss: phone.dismiss,
							label: dialog.label,
							open: true,
							pending: dialog.pending,
							toolbar: {actions: dialog.toolbar, choose: phone.choose}
						} satisfies SheetCommon
						if (Predicate.isTagged(dialog, 'Expose')) {
							return exposeSheetOptions(phone, system, dialog, {
								...common,
								toolbar: {...common.toolbar, actions: Array.filter(dialog.toolbar, action => action.id !== 'reach')}
							})
						}
						return actionSheet(h, drawing, system, dialog, common)
					})
				)
			)
		},
		Option.none()
	)
}
