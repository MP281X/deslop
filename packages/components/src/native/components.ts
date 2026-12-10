import type {Native} from '@effect/ui-native'

import {Array, Match, Function, Option, Predicate, String, pipe} from 'effect'

import type {View} from 'effect/ui'

import {box} from './box.ts'
import {History, Sparkline, Stacked} from './chart.ts'
import {Layout} from './design.ts'
import {drawAs} from './drawing.ts'
import {Modifier} from './modifiers.ts'
import type {FontWeight, TextStyle} from './modifiers.ts'
import {row} from './pane.ts'
import {systemText} from './recycled.ts'
import {NO_SEPARATOR, hosted, system} from './swift-ui.ts'
import {nativeColor} from './theme.ts'
import {formField} from './writing-field.ts'

import {keyed, numberTileLine, withHue} from '#src/shared/components.ts'
import type {Components} from '#src/shared/components.ts'
import type {PaneLeaf} from '#src/shared/model.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Hue, Scheme} from '#src/shared/styles.ts'

const WEIGHTS: Readonly<Record<string, FontWeight>> = {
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
}): Components<Native.H<M>, PaneLeaf<Native.NoTextInput<M>>, View.Content<M>> {
	const scheme = appearance.scheme
	const palette = palettes[scheme]
	// Charts draw in the app's own tint, whichever screen builds them.
	drawAs(appearance.hue, scheme)
	// The app's hue, on the marks that carry its identity: a progress bar's fill.
	const hueTint = Modifier.cases.tint.make({tint: palette.accent[appearance.hue]})
	function mount(child: Native.NoTextInput<M>) {
		return system.Host<M>().prop('matchContentsVertical', true).prop('modifiers', [NO_SEPARATOR]).children(child)
	}

	return withHue<Native.H<M>, PaneLeaf<Native.NoTextInput<M>>, View.Content<M>>(
		{
			bar: (_h, proportion) =>
				mount(
					system
						.Progress<M>()
						.prop('value', proportion)
						.prop('modifiers', [Modifier.cases.frame.make({width: Option.some(40)}), hueTint])
				),
			button: (_h, options) => {
				const button = options
					.press(system.Button<M>(), 'buttonPress')
					.prop('label', options.label)
					.prop('buttonRole', options.destructive === true ? 'destructive' : undefined)
					.prop('modifiers', [
						Modifier.cases.buttonStyle.make({style: 'glass'}),
						Modifier.cases.disabled.make({disabled: options.disabled === true}),
						Modifier.cases.accessibilityLabel.make({label: options.description ?? options.label})
					])
				return keyed(mount(button), Option.fromUndefinedOr(options.key))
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
								.prop('color', options.problem === true ? palette.error : color),
						options.image !== undefined &&
							system.sourceImage<M>(options.image.source, [Modifier.cases.aspectRatio.make({contentMode: 'fit'})]),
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
						empty.prop('modifiers', [
							Modifier.cases.contentShape.make({shape: 'rectangle'}),
							Modifier.cases.onTapGesture.make({})
						]),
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
																		Modifier.cases.disabled.make({disabled: item.disabled === true}),
																		Modifier.cases.accessibilityLabel.make({label: item.description ?? item.label})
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
				mount(system.Group<M>().children(Array.map(children, child => hosted(h, system, child)))).key(id),
			headline: (h, options) =>
				mount(
					system.Stack<M>().children(
						options.lead !== undefined && hosted(h, system, options.lead),
						options.dot !== undefined &&
							system
								.Image<M>()
								.prop('systemName', 'circle.fill')
								.prop('modifiers', [Modifier.cases.foregroundStyle.make({style: palette[options.dot]})]),
						system
							.Column<M>()
							.prop('alignment', 'leading')
							.children(
								systemText<M>(system, options.title, 'title2'),
								options.line !== undefined && systemText<M>(system, options.line, 'subheadline')
							)
					)
				),
			history: (h, hue, options) => History(h, hue, options),
			image: (_h, options) =>
				system
					.Host<M>()
					.style({height: options.size, width: options.size})
					.children(system.sourceImage<M>(options.source, [Modifier.cases.aspectRatio.make({contentMode: 'fit'})])),
			layout: (h, options) => Layout(h, options, scheme),
			logs: (_h, text) =>
				mount(
					systemText<M>(system, text, 'caption').prop('modifiers', [
						Modifier.cases.font.make({design: Option.some('monospaced'), textStyle: Option.some('caption')})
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
								// A message with nothing to press is one the screen waits on, such as a sign-in.
								.children(
									Array.isReadonlyArrayEmpty(actions)
										? system.Progress<M>()
										: Array.map(actions, action => hosted(h, system, action))
								)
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
							...Option.toArray(
								Option.map(retry, press => press(system.Button<M>().prop('label', 'Retry'), 'buttonPress'))
							)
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
								options.value === undefined ? '—' : String.trim(`${options.value} ${options.unit ?? ''}`),
								'title2'
							),
							line !== undefined && systemText<M>(system, line, 'caption'),
							options.value !== undefined &&
								options.progress !== undefined &&
								system.Progress<M>().prop('value', options.progress).prop('modifiers', [hueTint]),
							options.value !== undefined &&
								options.trend !== undefined &&
								hosted(h, system, Sparkline(h, options.trend, scheme))
						)
				)
			},
			paragraph: (_h, text) => mount(systemText<M>(system, text, 'body')),
			regularSheetHeight: Option.some(0.58),
			// The one quiet row of the calm template, which a list's selection opens.
			row: (_h, _hue, options) =>
				row<M>(system, {
					color: Option.getOrUndefined(
						Option.map(options.item.problem, problem => palette[problem.status === 'error' ? 'error' : 'warning'])
					),
					id: options.item.id,
					name: options.item.title,
					value: Option.getOrUndefined(options.item.trailing)
				}),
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
								Modifier.cases.font.make({size: Option.some(7)}),
								Modifier.cases.foregroundStyle.make({style: color})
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
							Modifier.cases.font.make({
								textStyle: Option.some(
									pipe(
										Match.value(style.fontSize ?? 16),
										Match.when(size => size >= 32, Function.constant<TextStyle>('largeTitle')),
										Match.when(size => size >= 26, Function.constant<TextStyle>('title')),
										Match.when(size => size >= 20, Function.constant<TextStyle>('title3')),
										Match.when(size => size >= 15, Function.constant<TextStyle>('body')),
										Match.when(size => size >= 13, Function.constant<TextStyle>('subheadline')),
										Match.orElse(Function.constant<TextStyle>('caption'))
									)
								),
								weight: Option.fromUndefinedOr(WEIGHTS[style.fontWeight ?? 'normal'])
							}),
							...pipe(
								style.color,
								Option.liftPredicate(Predicate.isString),
								Option.map(color => Modifier.cases.foregroundStyle.make({style: nativeColor(scheme, color)})),
								Array.fromOption
							)
						])
				),
			textField: (h, options) =>
				mount(
					formField(h, system, {
						disabled: options.disabled,
						input: options.input,
						key: options.label,
						keyboard: options.keyboard,
						label: options.label,
						placeholder: options.placeholder,
						title: options.label,
						value: options.value
					})
				),
			view: (h, options, children) => box(h, system, scheme, options, children)
		},
		palette.accent[appearance.hue]
	)
}
