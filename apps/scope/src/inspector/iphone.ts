import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option} from 'effect'

import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import {paneChildren} from '@deslop/components/model'
import {ListDetail} from '@deslop/components/native'
import {Hinge} from '@deslop/components/native/duo'
import {hosted, neutralTint} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import {pulling} from '@deslop/components/native/refresh'
import {nativeColor} from '@deslop/components/native/theme'
import {colors} from '@deslop/components/styles'

import type {ScopeScreen} from '#app'

import {MARKS, sourceMark} from '#activity/screen.ts'
import {sourceFilters} from '#directory/screen.ts'
import type {PhoneList, Surface} from '#list/iphone.ts'
import {spanKey} from '#telemetry/contract.ts'
import {timelineOffset} from '#traces/iphone.ts'
import {detailHeading} from '#traces/screen.ts'

// The Duo's list and detail: with a span chosen, beside the list or in a sheet over it, and the apps along the list's foot.
export function DuoList(host: Native.H<never>, screen: ScopeScreen, options: PhoneList, surface: Surface) {
	const ring = nativeColor(surface.scheme, colors.outline)
	const waterfall = paneChildren(options.detail?.content)
	const body = Boolean.match(screen.detail.state === 'ready', {
		onFalse: () => [
			surface.system
				.Column<never>()
				.prop('modifiers', [{$type: 'containerRelativeFrame', axes: 'vertical'}])
				.children(Array.map(waterfall, part => hosted(host, surface.system, part)))
		],
		onTrue: () => waterfall
	})
	// Inside a sheet, Close sits on the rail instead.
	function inspect(closable: boolean) {
		return [
			surface.system
				.Stack<never>()
				.prop('modifiers', [
					{$type: 'padding', all: 10},
					{
						$type: 'strokeBorder',
						content: {color: ring, type: 'color'},
						cornerRadius: 8,
						shape: 'roundedRectangle',
						style: {lineWidth: 3}
					}
				])
				.children(
					surface.system
						.Column<never>()
						.prop('alignment', 'leading')
						.children(
							systemText<never>(
								surface.system,
								Option.match(surface.selected, {onNone: Function.constant('Span'), onSome: span => span.name}),
								'headline'
							),
							screen.detail.state === 'ready' &&
								Option.match(screen.detail.span, {
									onNone: Function.constUndefined,
									onSome: span =>
										systemText<never>(surface.system, `${span.row.line} · ${span.row.trailing}`, 'subheadline')
								})
						),
					surface.system.Spacer<never>(),
					closable &&
						screen.selection.back(
							surface.system
								.Button<never>()
								.prop('label', 'Close span')
								.prop('systemImage', 'xmark')
								.prop('modifiers', [{$type: 'labelStyle', style: 'iconOnly'}, neutralTint]),
							'buttonPress'
						)
				),
			...paneChildren(options.detail?.rail?.content)
		]
	}
	const inspected = inspect(true)
	const column = Option.isSome(surface.selected) && surface.pose.display === 'inner'
	const presented = Option.filter(surface.selected, () => !column)
	const clearance = Array.fromOption(
		Option.map(presented, () =>
			surface.system
				.Spacer<never>()
				.prop('modifiers', [{$type: 'frame', height: Dimensions.get('window').height * 0.55}])
		)
	)
	const scroll = Option.map(presented, bar => ({key: spanKey(bar), y: timelineOffset(surface.timeline, bar)}))
	return host.view.style({flex: 1}).children(
		Hinge<never>(surface.system, surface.pose),
		ListDetail(
			host,
			{
				...options,
				detail: Option.getOrUndefined(
					Option.map(Option.fromUndefinedOr(options.detail), panel => ({
						...panel,
						content: Boolean.match(column, {onFalse: () => [...body, ...clearance], onTrue: () => inspected}),
						heading: detailHeading(screen.detail)
					}))
				),
				list: Boolean.match(column, {
					onFalse: () => ({
						...options.list,
						leading: undefined,
						search: {
							...surface.filter,
							cancel: surface.filter.clear,
							label: 'Search',
							placeholder: surface.filter.label
						}
					}),
					onTrue: () => ({
						...options.list,
						leading: undefined,
						rows: () => body,
						title: '',
						toolbar: undefined,
						top: undefined
					})
				}),
				sheet: Option.match(presented, {
					onNone: () => options.sheet,
					onSome: () => ({
						body: inspect(false),
						dismiss: screen.selection.back,
						height: 0.55,
						label: 'Span',
						open: true,
						toolbar: {
							actions: [{id: 'close', label: 'Close', symbol: 'xmark'}],
							choose: (el, event) => screen.selection.back(el, event)
						}
					})
				})
			},
			surface.scheme,
			surface.system,
			{
				duo: true,
				duoArtwork: MARKS.scope,
				duoListContent: {rows: Boolean.match(column, {onFalse: () => options.list.rows, onTrue: () => () => body})},
				// The icon opens the overview again, as it opened this list from it.
				duoRail: {choose: screen.toolbar.choose, icon: {id: 'overview', label: 'Overview', source: MARKS.scope}},
				...(!column && {
					duoListFooter: surface.system
						.Scroll<never>()
						.prop('axes', 'horizontal')
						.prop('modifiers', [{$type: 'scrollIndicators', visibility: 'hidden'}])
						.children(
							surface.system
								.Stack<never>()
								.prop('spacing', 6)
								.prop('modifiers', [{$type: 'padding', horizontal: 8, vertical: 4}, neutralTint])
								.children(
									Array.map(sourceFilters(screen), app => {
										const mark = sourceMark(app.name)
										return screen
											.pickApp(surface.system.Button<never>(), 'buttonPress', app.id)
											.key(app.id)
											.prop('modifiers', [
												{
													$type: 'buttonStyle',
													style: Boolean.match(app.active, {
														onFalse: Function.constant('glass'),
														onTrue: Function.constant('glassProminent')
													})
												},
												{$type: 'accessibilityLabel', label: app.name},
												...Boolean.match(app.active, {
													onFalse: Array.empty,
													onTrue: () => [{$type: 'accessibilityAddTraits', traits: ['isSelected']}]
												}),
												neutralTint
											])
											.children(
												Boolean.match(mark === undefined, {
													onFalse: () =>
														surface.system.sourceImage<never>(mark ?? '', [
															{$type: 'aspectRatio', contentMode: 'fit'},
															{$type: 'frame', height: 19, width: 19}
														]),
													onTrue: () => systemText<never>(surface.system, app.name, 'caption')
												})
											)
									}),
									surface.filter.changeMode(
										surface.system
											.Button<never>()
											.prop(
												'label',
												Boolean.match(surface.filter.logs, {
													onFalse: Function.constant('Logs'),
													onTrue: Function.constant('Operations')
												})
											)
											.prop('modifiers', [{$type: 'buttonStyle', style: 'glass'}, neutralTint]),
										'buttonPress',
										!surface.filter.logs
									)
								)
						)
				}),
				duoMenu: 'traces',
				hideInitialPlaceholder: screen.hideInitialPlaceholder && !screen.interactiveRange,
				refresh: pulling(screen.pull, screen.pulling),
				rememberDetailScroll: true,
				reveal: Option.getOrUndefined(scroll),
				scrollRows: true
			}
		)
	)
}
