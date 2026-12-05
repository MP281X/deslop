import type {Native} from '@effect/ui-native'

import {Array, Boolean, Match, Function, Option, Predicate, String, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import type {View} from 'effect/ui'

import {box} from './box.ts'
import {History, Sparkline, Stacked} from './chart.ts'
import {Layout, ListDetail} from './design.ts'
import {defaultSystem, hosted} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {systemText} from './recycled.ts'
import {NO_SEPARATOR} from './row-action.ts'
import {NativeField} from './search-binding.ts'
import {Row} from './swipe.ts'
import {nativeColor} from './theme.ts'

import {keyed, numberTileLine, withHue} from '#src/shared/components.ts'
import type {Components} from '#src/shared/components.ts'
import type {PaneLeaf} from '#src/shared/model.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Hue, Scheme} from '#src/shared/styles.ts'

const WEIGHTS: Readonly<Record<string, string>> = {
	'100': 'ultraLight',
	'200': 'thin',
	'300': 'light',
	'400': 'regular',
	'500': 'medium',
	'600': 'semibold',
	'700': 'bold',
	'800': 'heavy',
	'900': 'black',
	bold: 'bold',
	normal: 'regular'
}

// The drawing for one app: its hue tints the glyph chips and the chart.
export function nativeComponents<M>(appearance: {
	hue: Hue
	scheme: Scheme
	system?: ExpoUi
}): Components<Native.H<M>, PaneLeaf<Native.NoTextInput<M>>, View.Content<M>> {
	const scheme = appearance.scheme
	const palette = palettes[scheme]
	const system = appearance.system ?? defaultSystem(expoUiPackage)
	const accent = palette.accent[appearance.hue]
	function mount(child: Native.NoTextInput<M>) {
		return system
			.Host<M>()
			.prop('matchContentsVertical', true)
			.prop('seedColor', accent)
			.prop('modifiers', [NO_SEPARATOR])
			.children(child)
	}

	return withHue<Native.H<M>, PaneLeaf<Native.NoTextInput<M>>, View.Content<M>>(
		{
			bar: (_h, proportion) =>
				mount(
					system
						.Progress<M>()
						.prop('value', proportion)
						.prop('modifiers', [{$type: 'frame', width: 40}])
				),
			button: (_h, options) => {
				const button = options
					.press(system.Button<M>(), 'buttonPress')
					.prop('label', options.label)
					.prop(
						'buttonRole',
						Boolean.match(options.destructive === true, {
							onFalse: Function.constUndefined,
							onTrue: Function.constant('destructive')
						})
					)
					.prop('modifiers', [
						{$type: 'buttonStyle', style: 'glass'},
						{$type: 'disabled', disabled: options.disabled === true},
						{$type: 'accessibilityLabel', label: options.description ?? options.label}
					])
				return keyed(mount(button), options.key)
			},
			caption: (_h, text) => mount(systemText<M>(system, text, 'caption')),
			chip: (_h, color, options) => {
				const size = options.size ?? 36
				return system
					.Host<M>()
					.style({height: size, width: size})
					.children(
						options.symbol !== undefined &&
							system
								.Image<M>()
								.prop('systemName', options.symbol)
								.prop('size', size / 2)
								.prop(
									'color',
									Boolean.match(options.problem === true, {onFalse: () => color, onTrue: () => palette.error})
								),
						options.image !== undefined &&
							system.sourceImage<M>(options.image.source, [{$type: 'aspectRatio', contentMode: 'fit'}]),
						options.text !== undefined && systemText<M>(system, options.text, 'headline')
					)
			},
			empty: (_h, options) => {
				const empty = Option.match(Option.fromUndefinedOr(options.title), {
					onNone: () => system.Unavailable<M>().prop('title', options.line),
					onSome: title => system.Unavailable<M>().prop('title', title).prop('description', options.line)
				}).prop('systemImage', 'tray')
				if (options.press === undefined) return mount(empty)
				return mount(
					options.press(
						empty.prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}, {$type: 'onTapGesture'}]),
						'globalEvent'
					)
				)
			},
			facts: (_h, options) => [
				...Array.map(options.values, fact =>
					mount(
						system
							.Labeled<M>()
							.prop('label', fact.label)
							.children(
								system
									.Slot<M>()
									.prop('name', 'content')
									.children(systemText<M>(system, fact.value, 'body'))
							)
					).key(fact.label)
				),
				...Array.fromOption(
					Option.map(Option.fromUndefinedOr(options.choices), choices =>
						mount(
							system
								.Labeled<M>()
								.prop('label', choices.label)
								.children(
									system
										.Slot<M>()
										.prop('name', 'content')
										.children(
											system.Stack<M>().children(
												Array.map(choices.items, item =>
													Option.match(Option.fromUndefinedOr(item.press), {
														onNone: () => systemText<M>(system, item.label, 'body').key(item.id),
														onSome: press =>
															press(
																system
																	.Button<M>()
																	.key(item.id)
																	.prop('label', item.label)
																	.prop('modifiers', [
																		{$type: 'disabled', disabled: item.disabled === true},
																		{$type: 'accessibilityLabel', label: item.description ?? item.label}
																	]),
																'buttonPress'
															)
													})
												)
											)
										)
								)
						)
					)
				)
			],
			figures: (_h, values) =>
				mount(
					system.Stack<M>().children(
						Array.map(values, item =>
							system
								.Column<M>()
								.key(item.label)
								.children(systemText<M>(system, item.value, 'headline'), systemText<M>(system, item.label, 'caption'))
						)
					)
				),
			form: (h, id, _submit, children) =>
				mount(
					system
						.Column<M>()
						.prop('alignment', 'leading')
						.children(Array.map(children, child => hosted(h, system, child)))
				).key(id),
			headline: (h, options) =>
				mount(
					system.Stack<M>().children(
						options.lead !== undefined && hosted(h, system, options.lead),
						options.dot !== undefined &&
							system
								.Image<M>()
								.prop('systemName', 'circle.fill')
								.prop('modifiers', [{$type: 'foregroundStyle', style: {color: palette[options.dot], type: 'color'}}]),
						system
							.Column<M>()
							.prop('alignment', 'leading')
							.children(
								systemText<M>(system, options.title, 'title2'),
								options.line !== undefined && systemText<M>(system, options.line, 'subheadline')
							)
					)
				),
			history: (h, hue, options) => History(h, hue, options, scheme),
			image: (_h, options) =>
				system
					.Host<M>()
					.style({height: options.size, width: options.size})
					.children(system.sourceImage<M>(options.source, [{$type: 'aspectRatio', contentMode: 'fit'}])),
			layout: (h, options) => Layout(h, options, scheme, accent),
			listDetail: (h, options) => ListDetail(h, options, scheme, undefined, {accent}),
			logs: (_h, text) =>
				mount(
					systemText<M>(system, text, 'caption').prop('modifiers', [
						{$type: 'font', design: 'monospaced', textStyle: 'caption'}
					])
				),
			message: (h, text, actions) =>
				mount(
					system
						.Unavailable<M>()
						.prop('title', text)
						.prop('systemImage', 'exclamationmark.circle')
						.children(
							system
								.Slot<M>()
								.prop('name', 'actions')
								.children(Array.map(actions, action => hosted(h, system, action)))
						)
				),
			metric: (h, options) =>
				mount(
					system
						.Stack<M>()
						.children(
							options.leading !== undefined && hosted(h, system, options.leading),
							options.wide === true &&
								options.trend !== undefined &&
								hosted(h, system, Sparkline(h, options.trend, scheme)),
							systemText<M>(system, `${options.value}${options.unit ?? ''}`, 'body')
						)
				),
			notice: (_h, text, retry) =>
				mount(
					system
						.Column<M>()
						.children(
							systemText<M>(system, text, 'callout'),
							retry?.(system.Button<M>().prop('label', 'Retry'), 'buttonPress')
						)
				),
			numberTile: (h, options) => {
				const line = numberTileLine(options)
				return mount(
					system
						.Column<M>()
						.prop('alignment', 'leading')
						.children(
							systemText<M>(system, options.label, 'caption'),
							systemText<M>(
								system,
								Boolean.match(options.value === undefined, {
									onFalse: () => String.trim(`${options.value} ${options.unit ?? ''}`),
									onTrue: Function.constant('—')
								}),
								'title2'
							),
							line !== undefined && systemText<M>(system, line, 'caption'),
							options.value !== undefined &&
								options.progress !== undefined &&
								system.Progress<M>().prop('value', options.progress),
							options.value !== undefined &&
								options.trend !== undefined &&
								hosted(h, system, Sparkline(h, options.trend, scheme))
						)
				)
			},
			paragraph: (_h, text) => mount(systemText<M>(system, text, 'body')),
			regularSheetHeight: 0.58,
			row: (h, hue, row) =>
				Row(
					h,
					// A row that opens something says so, as the system's navigation rows do.
					{...row, chevron: row.chevron ?? (row.select !== undefined && 'right')},
					hue,
					scheme,
					undefined,
					Option.getOrUndefined(
						Option.liftPredicate(
							row.item.title,
							() => appearance.hue === 'trips' || appearance.hue === 'stash' || appearance.hue === 'opm'
						)
					)
				),
			rowWithAction: (h, id, row, action) =>
				mount(
					system.Stack<M>().children(hosted(h, system, row), action !== undefined && hosted(h, system, action))
				).key(id),
			section: (h, title, content) =>
				mount(
					system
						.Column<M>()
						.prop('alignment', 'leading')
						.children(title !== '' && systemText<M>(system, title, 'headline'), hosted(h, system, content))
				),
			skeleton: () => mount(system.Progress<M>()),
			sparkline: (h, options) => Sparkline(h, options, scheme),
			stacked: (h, options) => Stacked(h, options, scheme),
			status: (_h, options) => {
				const color = pipe(
					Match.value(options.tone),
					Match.when('identity', () => palette.accent[options.hue ?? appearance.hue]),
					Match.orElse(kind => palette[kind])
				)
				return mount(
					system.Stack<M>().children(
						system
							.Image<M>()
							.prop('systemName', 'circle.fill')
							.prop('modifiers', [
								{$type: 'font', size: 7},
								{$type: 'foregroundStyle', style: {color, type: 'color'}}
							]),
						systemText<M>(system, options.label, 'caption')
					)
				)
			},
			text: (_h, style, text) =>
				mount(
					system
						.Text<M>()
						.prop('text', text)
						.prop('modifiers', [
							{
								$type: 'font',
								textStyle: pipe(
									Match.value(style.fontSize ?? 16),
									Match.when(size => size >= 32, Function.constant('largeTitle')),
									Match.when(size => size >= 26, Function.constant('title')),
									Match.when(size => size >= 20, Function.constant('title3')),
									Match.when(size => size >= 15, Function.constant('body')),
									Match.when(size => size >= 13, Function.constant('subheadline')),
									Match.orElse(Function.constant('caption'))
								),
								weight: WEIGHTS[style.fontWeight ?? 'normal']
							},
							...pipe(
								style.color,
								Option.liftPredicate(Predicate.isString),
								Option.map(color => ({
									$type: 'foregroundStyle',
									style: {color: nativeColor(scheme, color), type: 'color'}
								})),
								Array.fromOption
							)
						])
				),
			textField: (h, options) =>
				mount(
					NativeField(h, {
						key: options.label,
						view: field =>
							system
								.Column<M>()
								.prop('alignment', 'leading')
								.children(
									systemText<M>(system, options.label, 'caption'),
									field.bind(
										options.input(
											system
												.Field<M>()
												.prop('placeholder', options.placeholder)
												.prop('text', field.id)
												.prop('modifiers', [
													{$type: 'textFieldStyle', style: 'roundedBorder'},
													{$type: 'disabled', disabled: options.disabled},
													{$type: 'accessibilityLabel', label: options.label}
												]),
											'textChange'
										),
										options.value
									)
								)
					})
				),
			view: (h, options, children) => box(h, system, scheme, options, children)
		},
		palette.accent[appearance.hue]
	)
}
