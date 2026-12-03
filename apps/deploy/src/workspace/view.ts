import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Predicate, Schema, String} from 'effect'

import type {View} from 'effect/ui'

import type {SparklineOptions} from '@deslop/components/components'
import {paneChildren} from '@deslop/components/model'
import type {PaneLeaf, PaneTitle} from '@deslop/components/model'
import {ListDetail} from '@deslop/components/native'
import {Sparkline} from '@deslop/components/native/chart'
import {nativeComponents} from '@deslop/components/native/components'
import {hosted, systemRow} from '@deslop/components/native/expo-ui'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {ListFilter} from '@deslop/components/native/list-filter'
import {systemText} from '@deslop/components/native/recycled'
import {Row} from '@deslop/components/native/swipe'
import {nativeColor, nativeStyles} from '@deslop/components/native/theme'
import type {Scheme} from '@deslop/components/styles'
import {colors, hues, palettes} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'
import {Workspace} from '#view'
import type {DeployUi} from '#view'

import {artwork} from '#inventory/artwork.gen.ts'
import {filteredInventory, listRows} from '#inventory/view.ts'
import {MachineChart} from '#machine-history/view.ts'
import {MACHINE} from '#machine/screen.ts'
import {NativeProcessHistory} from '#processes/view.ts'

function trend(
	h: Native.H<never>,
	system: ExpoUi,
	options: SparklineOptions,
	scheme: Scheme,
	width: number,
	height: number
) {
	return hosted(
		h,
		system,
		Sparkline(h, {...options, hue: 'deploy'}, scheme).style({height, overflow: 'hidden', width}),
		width
	)
}

function detailHeading(
	host: Native.H<never>,
	system: ExpoUi,
	heading: PaneTitle<PaneLeaf<Native.NoTextInput<never>>>,
	showTitle: boolean
) {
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
	const drawing: DeployUi<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
		...components,
		detailStatus: true,
		listDetail: (host, options) => {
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
									listRows<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>>(
										host,
										filteredInventory(screen, filter.matches),
										active,
										roomy,
										{
											...drawing,
											metric: (nativeHost, value) => {
												const [memory, cpu] = String.split(value.value, '\n')
												if (cpu === undefined) return components.metric(nativeHost, value)
												return system.Stack<never>().children(
													value.wide === true &&
														value.trend !== undefined &&
														trend(nativeHost, system, value.trend, scheme, 54, 28),
													system
														.Column<never>()
														.prop('alignment', 'trailing')
														.children(
															systemText<never>(system, memory, 'subheadline'),
															system
																.Text<never>()
																.prop('text', cpu)
																.prop('modifiers', [
																	{$type: 'font', textStyle: 'caption', weight: 'semibold'},
																	{$type: 'padding', horizontal: 6, vertical: 2},
																	{
																		$type: 'background',
																		shape: 'capsule',
																		style: {color: `${palettes[scheme].accent.deploy}22`, type: 'color'}
																	}
																])
														)
												)
											},
											notice: (_nativeHost, text) =>
												system.Unavailable<never>().prop('title', text).prop('systemImage', 'tray'),
											row: (nativeHost, row) =>
												systemRow(
													nativeHost,
													system,
													Boolean.match(row.item.id === MACHINE && screen.machine !== undefined, {
														onFalse: () => Row(nativeHost, row, palettes[scheme].accent.deploy, scheme, 'list'),
														onTrue: () =>
															system.Stack<never>().children(
																system
																	.Column<never>()
																	.prop('alignment', 'leading')
																	.children(
																		systemText<never>(system, row.item.title, 'subheadline'),
																		system
																			.Stack<never>()
																			.prop('alignment', 'firstTextBaseline')
																			.prop('spacing', 4)
																			.children(
																				systemText<never>(system, row.item.trailing ?? '—', 'largeTitle'),
																				systemText<never>(system, 'CPU', 'caption')
																			),
																		systemText<never>(system, row.item.line, 'caption')
																	),
																system.Spacer<never>(),
																screen.machine !== undefined &&
																	trend(
																		nativeHost,
																		system,
																		{
																			duration: screen.duration,
																			hue: 'deploy',
																			now: screen.now,
																			readings: screen.machine.readings
																		},
																		scheme,
																		Boolean.match(roomy, {
																			onFalse: Function.constant(72),
																			onTrue: Function.constant(138)
																		}),
																		48
																	)
															)
													}),
													row,
													true
												).key(row.item.id),
											section: (_host, title, content) =>
												system.Section<never>().prop('title', title).children(content),
											view: (_host, view, children) =>
												system
													.Slot<never>()
													.key(view.key ?? 'section')
													.prop('name', 'content')
													.children(...children)
										}
									),
								top: undefined
							},
							search: {...filter, label: 'Search'}
						},
						scheme,
						system,
						{
							accent: palettes[scheme].accent.deploy,
							duo: true,
							...((screen.machineSelected || (fullyOpen && screen.detail?.charted === true)) && {
								duoArtwork: artwork.deploy
							}),
							...(fullyOpen &&
								screen.detail?.charted === true &&
								panel?.heading !== undefined && {
									duoDetailContent: [detailHeading(host, system, panel.heading, false), ...paneChildren(panel.content)]
								}),
							hideInitialPlaceholder: screen.hideInitialPlaceholder,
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
	return Workspace(h, {...screen, selection: {...screen.selection, select: screen.selectNative}}, drawing)
}
