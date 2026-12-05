import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Predicate, Schema, pipe} from 'effect'

import {paneChildren} from '@deslop/components/model'
import type {PaneRead, PaneTitle, ToolbarAction, ToolbarOptions} from '@deslop/components/model'
import {ListDetail} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {hosted, systemRow} from '@deslop/components/native/expo-ui'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {ListFilter} from '@deslop/components/native/list-filter'
import {systemText} from '@deslop/components/native/recycled'
import {pulling} from '@deslop/components/native/refresh'
import {Row} from '@deslop/components/native/swipe'
import {nativeColor, nativeStyles} from '@deslop/components/native/theme'
import {workspace} from '@deslop/components/shell'
import type {Scheme} from '@deslop/components/styles'
import {colors, hues, palettes} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {appHeading, appRows} from '#app-detail/iphone.ts'
import {exposeSheetOptions} from '#exposures/iphone.ts'
import {artwork} from '#inventory/artwork.gen.ts'
import {actionSheet, inventoryRows} from '#inventory/iphone.ts'
import {filteredInventory} from '#inventory/screen.ts'
import {MachineChart, overview, workerTiles} from '#machine-history/iphone.ts'
import {DeployBoard} from '#machine/iphone.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi, SheetCommon} from '#metrics/iphone.ts'
import {NativeProcessHistory} from '#processes/iphone.ts'
import {listRead} from '#workspace/screen.ts'

function detailHeading(host: PhoneHost, system: ExpoUi, heading: PaneTitle<PhoneLeaf>, showTitle: boolean) {
	if (!showTitle && heading.subtitle === undefined && heading.badge === undefined) return undefined
	return system
		.Stack<never>()
		.prop('spacing', 12)
		.children(
			showTitle && heading.leading !== undefined && hosted(host, system, heading.leading, 44),
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.children(
					showTitle && systemText<never>(system, heading.title, 'title2'),
					heading.subtitle !== undefined && systemText<never>(system, heading.subtitle, 'subheadline')
				),
			system.Spacer<never>(),
			heading.badge !== undefined && hosted(host, system, heading.badge)
		)
}

export function IPhoneWorkspace(
	h: Native.H<never>,
	screen: DeployScreen,
	scheme: Scheme,
	system: ExpoUi,
	fullyOpen: boolean
) {
	const components = nativeComponents<never>({hue: hues.deploy, scheme, system})
	const drawing: PhoneUi = {
		...components,
		listDetail: (host, options) => {
			// Without an app chosen or the list asked for, the home is the machine and the services busy in the range.
			if (screen.selection.id === undefined && !screen.listed) return DeployBoard(host, {scheme, screen, system})
			const panel = options.detail
			const detail = Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(panel), value => {
					if (value.heading === undefined || value.state.state === 'failed' || value.state.state === 'loading') {
						return value
					}
					return {
						...value,
						content: [detailHeading(host, system, value.heading, true), ...paneChildren(value.content)],
						heading: undefined
					}
				})
			)
			return ListFilter(host, {
				key: 'inventory-filter',
				view: filter =>
					ListDetail(
						host,
						{
							...options,
							detail,
							list: {
								...options.list,
								leading: undefined,
								rows: (active, _wide, roomy) =>
									inventoryRows(host, filteredInventory(screen, filter), drawing, {active, roomy, scheme, system}),
								top: undefined
							},
							search: {...filter, label: 'Search'}
						},
						scheme,
						system,
						{
							accent: palettes[scheme].accent.deploy,
							duo: true,
							// The inventory opens over the home from the rail's icon, which returns to it.
							...(screen.listed && {
								duoRail: {choose: screen.choose, icon: {id: 'services', label: 'Overview', source: artwork.deploy}}
							}),
							...((screen.machineSelected || (fullyOpen && screen.detail?.charted === true)) && {
								duoArtwork: artwork.deploy
							}),
							...(fullyOpen &&
								screen.detail?.charted === true &&
								panel?.heading !== undefined && {
									duoDetailContent: [detailHeading(host, system, panel.heading, false), ...paneChildren(panel.content)]
								}),
							hideInitialPlaceholder: screen.hideInitialPlaceholder,
							refresh: pulling(screen.pull, screen.pulling),
							rememberDetailScroll: true
						}
					)
			})
		},
		machineHistory: (host, options) => MachineChart(host, options, scheme, system),
		...(fullyOpen && {processHistory: (host, options) => NativeProcessHistory(host, options, scheme, system)}),
		rangeControl: () =>
			screen
				.choose(
					system
						.Picker<never>()
						.prop('label', 'Range')
						.prop('selection', screen.range)
						.prop('modifiers', [{$type: 'pickerStyle', style: 'segmented'}]),
					'selectionChange',
					event => {
						if (Predicate.hasProperty(event, 'selection') && Schema.is(TimeFrame)(event.selection)) {
							return event.selection
						}
						return undefined
					},
					true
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
			return systemRow(host, system, Row(host, row, palettes[scheme].accent.deploy, scheme, 'menu'), row, false).key(
				row.item.id
			)
		},
		site: (host, site, open) => {
			const styles = nativeStyles(scheme)
			return host.view
				.key(site.id)
				.style(styles.titleLine)
				.children(
					site.status !== undefined &&
						host.view.style({...styles.dot, backgroundColor: nativeColor(scheme, colors[site.status])}),
					Option.match(Option.fromUndefinedOr(site.url), {
						onNone: () => host.text.style(styles.body).children(site.label),
						onSome: url => components.button(host, {label: site.label, press: open(url)})
					}),
					site.line !== undefined && host.text.style({...styles.line, flexShrink: 1}).children(site.line)
				)
		},
		skeleton: host => (!screen.hideInitialPlaceholder || screen.interactiveHistory) && components.skeleton(host)
	}
	const phone = {...screen, selection: {...screen.selection, select: screen.selectNative}}
	const heading = Option.match(Option.fromUndefinedOr(phone.detail), {
		onNone: () => ({
			leading: drawing.chip(h, {size: 56, symbol: 'cpu'}),
			title:
				phone.machine?.name ??
				Boolean.match(phone.machineSelected, {onFalse: Function.constant('App'), onTrue: Function.constant('Machine')})
		}),
		onSome: app => appHeading(h, drawing, app)
	})
	const processView = phone.detail?.charted === true && fullyOpen
	const detailRanges = Boolean.match(phone.machineSelected || processView, {
		onFalse: Array.empty<ToolbarAction>,
		onTrue: () =>
			Array.map(TimeFrame.literals, frame => ({
				id: frame,
				label: frame,
				nativeText: frame,
				selected: frame === phone.range
			}))
	})
	const toolbar = {actions: [...detailRanges, ...phone.actions], choose: phone.choose}
	const read = listRead(phone)

	return workspace(h, drawing, phone, {
		detail: Boolean.match(read.state === 'loading' || read.state === 'failed', {
			onFalse: () => ({
				content: Option.match(Option.fromUndefinedOr(phone.detail), {
					onNone: () => overview(h, phone, drawing),
					onSome: app => appRows(h, phone, app, drawing)
				}),
				heading: Boolean.match(phone.machineSelected && phone.machine?.history !== undefined, {
					onFalse: () => heading,
					onTrue: Function.constUndefined
				}),
				state: pipe(
					Option.fromUndefinedOr(phone.historyStatus),
					Option.filter(status => status.retry),
					Option.match({
						onNone: () => ({state: 'ready'}) satisfies PaneRead,
						onSome: status => ({retry: phone.retry, state: 'stale', text: status.text}) satisfies PaneRead
					})
				),
				toolbar
			}),
			onTrue: () => {
				if (phone.selection.id === undefined) return undefined
				return {heading, state: read, toolbar: {...toolbar, actions: detailRanges}}
			}
		}),
		list: {
			leading: drawing.image(h, {pixel: true, size: 28, source: artwork.deploy}),
			rows: Array.empty<PhoneLeaf>,
			state: listRead(phone),
			title: 'Deploy',
			toolbar: Option.match(Option.fromUndefinedOr(phone.signOutAccount), {
				onNone: () => ({actions: [], choose: phone.choose}),
				onSome: account => {
					const signOut = phone.accountSignOut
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
								symbol: 'line.3.horizontal.decrease'
							}
						],
						choose: (el, event, idOf) =>
							signOut.press(phone.choose(el, event, idOf), event, payload => idOf(payload) === 'sign-out')
					} satisfies ToolbarOptions
				}
			}),
			top: workerTiles(h, phone, drawing)
		},
		resizeList: {detailMinimum: 320, label: 'Resize Deploy list', minimum: 248},
		sheet: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(phone.dialog), dialog => {
				const common = {
					dismiss: phone.dismiss,
					label: dialog.label,
					open: true,
					pending: dialog.pending,
					toolbar: {actions: dialog.toolbar, choose: phone.choose}
				} satisfies SheetCommon
				if (Predicate.isTagged(dialog, 'Expose')) return exposeSheetOptions(h, phone, drawing, dialog, common)
				return actionSheet(h, phone, drawing, dialog, common)
			})
		)
	})
}
