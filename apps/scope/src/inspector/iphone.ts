import type {Native} from '@effect/ui-native'

import {Array, Function, Option} from 'effect'

import Dimensions from 'react-native/Libraries/Utilities/Dimensions'

import {paneChildren} from '@deslop/components/model'
import {ListDetail} from '@deslop/components/native'
import {Hinge} from '@deslop/components/native/duo'
import {hosted, neutralTint} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import {pulling} from '@deslop/components/native/refresh'

import type {ScopeScreen} from '#app'

import {MARKS} from '#activity/screen.ts'
import type {PhoneListOptions, Surface} from '#list/iphone.ts'
import {spanKey} from '#telemetry/contract.ts'
import {timelineOffset} from '#traces/iphone.ts'
import {detailHeading} from '#traces/screen.ts'

// The Duo's list and detail: with a span chosen, beside the list or in a sheet over it, and the apps along the list's foot.
export function DuoList(host: Native.H<never>, screen: ScopeScreen, options: PhoneListOptions, surface: Surface) {
	const waterfall = paneChildren(Option.fromUndefinedOr(options.detail?.content))
	const body =
		screen.detail.state === 'ready'
			? waterfall
			: [
					surface.system
						.Column<never>()
						.prop('modifiers', [{$type: 'containerRelativeFrame', axes: 'vertical'}])
						.children(Array.map(waterfall, part => hosted(host, surface.system, part)))
				]
	// Inside a sheet, Close sits on the rail instead.
	function inspect(request: {readonly closable: boolean}) {
		return [
			surface.system
				.Stack<never>()
				.key('span')
				.prop('modifiers', [{$type: 'padding', all: 16}])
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
										systemText<never>(
											surface.system,
											`${span.row.line} · ${Option.getOrElse(span.row.trailing, Function.constant(''))}`,
											'subheadline'
										)
								})
						),
					surface.system.Spacer<never>(),
					request.closable &&
						screen.selection.back(
							surface.system
								.Button<never>()
								.prop('label', 'Close span')
								.prop('systemImage', 'xmark')
								.prop('modifiers', [{$type: 'labelStyle', style: 'iconOnly'}, neutralTint]),
							'buttonPress'
						)
				),
			surface.system
				.Column<never>()
				.key('fields')
				.prop('alignment', 'leading')
				.prop('spacing', 16)
				.prop('modifiers', [{$type: 'padding', horizontal: 16}])
				.children(paneChildren(Option.fromUndefinedOr(options.detail?.rail?.content)))
		]
	}
	const inspected = inspect({closable: true})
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
						content: column ? inspected : [...body, ...clearance],
						heading: detailHeading(screen.detail)
					}))
				),
				list: column
					? {...options.list, leading: undefined, rows: () => body, title: '', toolbar: undefined, top: undefined}
					: {
							...options.list,
							leading: undefined,
							...Option.match(Option.fromUndefinedOr(options.search), {
								onNone: () => ({}),
								onSome: filter => ({
									search: {...filter, cancel: filter.clear, label: 'Search', placeholder: filter.label}
								})
							})
						},
				sheet: Option.match(presented, {
					onNone: () => options.sheet,
					onSome: () => ({
						body: inspect({closable: false}),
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
			{
				duo: true,
				duoArtwork: MARKS.scope,
				duoListContent: {rows: column ? () => body : options.list.rows, top: column ? undefined : options.list.top},
				// The icon opens the overview again, as it opened this list from it.
				duoRail: {choose: screen.toolbar.choose, icon: {id: 'overview', label: 'Overview', source: MARKS.scope}},
				hideInitialPlaceholder: screen.hideInitialPlaceholder && !screen.interactiveRange,
				refresh: pulling(screen.pull, {busy: screen.pulling}),
				rememberDetailScroll: true,
				reveal: Option.getOrUndefined(scroll),
				scrollRows: true,
				source: surface.system
			}
		)
	)
}
