import type {View} from '@effect/ui'
import type {Native} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Match, Function, Number, Option, String, pipe} from 'effect'

import {History, Sparkline, Stacked} from './chart.ts'
import {Card, DetailSkeleton, Layout, ListDetail, Measured, nativeControls} from './design.ts'
import {systemRow} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {NativeImage} from './host.ts'
import {Row} from './swipe.ts'
import {symbols} from './symbols.gen.ts'
import {nativeStyle, nativeStyles} from './theme.ts'

import {chipImageSize, keyed, numberTileLine, withHue} from '#src/shared/components.ts'
import type {Components, ImageOptions} from '#src/shared/components.ts'
import type {ButtonOptions, PaneLeaf} from '#src/shared/model.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Hue, Scheme} from '#src/shared/styles.ts'

const FIGURES = ['tabular-nums'] as const

// The drawing for one app: its hue tints the glyph chips and the chart.
export function nativeComponents<M>(appearance: {
	hue: Hue
	scheme: Scheme
	system?: ExpoUi
}): Components<Native.H<M>, PaneLeaf<Native.NoTextInput<M>>, View.Content<M>> {
	const scheme = appearance.scheme
	const styles = nativeStyles(scheme)
	const palette = palettes[scheme]
	const controls = nativeControls({scheme})

	function Button(h: Native.H<M>, options: ButtonOptions) {
		const element = options.press(options.press(h.view, 'press'), 'accessibilityTap')

		return keyed(
			controls.Button(
				h,
				Option.match(Option.fromUndefinedOr(options.description), {
					onNone: () => element,
					onSome: description => element.prop('accessibilityLabel', description)
				}),
				options.label,
				options.disabled,
				options.destructive
			),
			options.key
		)
	}

	function Caption(h: Native.H<M>, text: string) {
		return h.text.style(styles.line).children(text)
	}

	function Image(_h: Native.H<M>, options: ImageOptions) {
		return NativeImage<M>()
			.style({height: options.size, width: options.size})
			.prop('resizeMode', 'contain')
			.prop('source', [{height: options.size, scale: 1, uri: options.source, width: options.size}])
	}

	function Bar(h: Native.H<M>, proportion: number) {
		return h.view
			.style({backgroundColor: palette.rule, borderRadius: 2, height: 4, width: 40})
			.children(h.view.style({backgroundColor: styles.line.color, borderRadius: 2, height: 4, width: `${proportion}%`}))
	}

	return withHue<Native.H<M>, PaneLeaf<Native.NoTextInput<M>>, View.Content<M>>(
		{
			bar: Bar,
			button: Button,
			caption: Caption,
			chip: (h, accent, options) => {
				const size = options.size ?? 36
				const glyph = Boolean.match(options.problem === true, {onFalse: () => accent, onTrue: () => palette.error})
				const background = Boolean.match(options.symbol === undefined, {
					onFalse: () => `${glyph}38`,
					onTrue: () => palette.raised
				})
				const foreground = Boolean.match(options.symbol === undefined, {
					onFalse: () => glyph,
					onTrue: () => palette.ink
				})
				return h.view
					.style({
						...styles.chip,
						backgroundColor: background,
						borderRadius: Number.round(size / 4, 0),
						height: size,
						width: size
					})
					.children(
						options.symbol !== undefined &&
							Image(h, {pixel: false, size: Number.round(size / 2, 0), source: symbols[options.symbol]}).prop(
								'tintColor',
								foreground
							),
						options.image !== undefined &&
							Image(h, {
								pixel: options.image.pixel,
								size: chipImageSize(size, options.image.pixel),
								source: options.image.source
							}),
						options.text !== undefined &&
							h.text
								.style({color: foreground, fontSize: Number.round(size * 0.4, 0), fontWeight: '700'})
								.children(options.text)
					)
			},
			empty: (h, options) => {
				const screen = h.view.style({alignItems: 'center', flex: 1, gap: 18, justifyContent: 'center', minHeight: 240})
				const content = [
					Image(h, {pixel: true, size: 96, source: options.mark}),
					h.text.style(styles.emptyLine).children(options.line)
				]
				if (options.press === undefined) return screen.children(...content)
				return Pressable(h, {element: options.press(options.press(screen, 'press'), 'accessibilityTap'), props: {}})
					.prop('accessible', true)
					.prop('accessibilityRole', 'button')
					.prop('accessibilityLabel', options.line)
					.children(...content)
			},
			facts: (h, options) => [
				...Array.map(options.values, fact =>
					h.view
						.key(fact.label)
						.style({alignItems: 'center', flexDirection: 'row', gap: 8, justifyContent: 'space-between'})
						.children(
							h.text.style(styles.line).children(fact.label),
							h.text
								.style({...styles.line, color: palette.ink, flexShrink: 1, fontVariant: FIGURES, textAlign: 'right'})
								.children(fact.value)
						)
				),
				...Option.match(Option.fromUndefinedOr(options.choices), {
					onNone: Array.empty,
					onSome: found => [
						h.view
							.style({alignItems: 'center', flexDirection: 'row', gap: 8})
							.children(
								h.text.style(styles.line).children(found.label),
								h.view
									.style({
										alignItems: 'center',
										flex: 1,
										flexDirection: 'row',
										flexWrap: 'wrap',
										gap: 4,
										justifyContent: 'flex-end'
									})
									.children(
										Array.map(found.items, item =>
											Option.match(Option.fromUndefinedOr(item.press), {
												onNone: () => h.text.key(item.id).style(styles.body).children(item.label),
												onSome: press =>
													Button(h, {
														description: item.description,
														disabled: item.disabled,
														key: item.id,
														label: item.label,
														press
													})
											})
										)
									)
							)
					]
				})
			],
			figures: (h, values) =>
				h.view
					.style({columnGap: 16, flexDirection: 'row', flexWrap: 'wrap', rowGap: 8})
					.children(
						Array.map(values, item =>
							h.view
								.key(item.label)
								.children(
									h.text.style({...styles.heading, fontSize: 19, fontVariant: FIGURES}).children(item.value),
									h.text.style(styles.line).children(item.label)
								)
						)
					),
			form: (h, _id, _submit, children) => h.view.style({gap: 8}).children(...children),
			headline: (h, options) =>
				h.view.style({alignItems: 'center', flexDirection: 'row', gap: 14}).children(
					options.lead,
					h.view.style(styles.lead).children(
						h.view.style(styles.titleLine).children(
							options.dot !== undefined && h.view.style({...styles.dot, backgroundColor: palette[options.dot]}),
							h.text
								.style({...styles.headline, flexShrink: 1})
								.prop('accessibilityRole', 'header')
								.children(options.title)
						),
						options.line !== undefined && h.text.style(styles.figure).children(options.line)
					)
				),
			history: (h, hue, options) => History(h, hue, options, scheme),
			image: Image,
			layout: (h, options) => Layout(h, options, scheme),
			listDetail: (h, options) => ListDetail(h, options, scheme),
			logs: (h, text) =>
				h.text.style({...styles.body, fontFamily: 'ui-monospace', fontSize: 12, lineHeight: 17}).children(text),
			message: (h, text, actions) =>
				h.view
					.style({
						alignItems: 'flex-start',
						backgroundColor: palette.canvas,
						flex: 1,
						gap: 8,
						justifyContent: 'center',
						padding: 20
					})
					.children(h.text.style(styles.body).children(text), ...actions),
			metric: (h, options) =>
				h.view
					.style({alignItems: 'center', flexDirection: 'row', gap: 8})
					.children(
						options.leading,
						options.wide === true && options.trend !== undefined && Sparkline(h, options.trend, scheme),
						h.text
							.style(
								Boolean.match(options.wide === true, {
									onFalse: () => ({...styles.figure, fontVariant: FIGURES}),
									onTrue: () => ({...styles.figure, fontVariant: FIGURES, minWidth: 92, textAlign: 'right' as const})
								})
							)
							.children(`${options.value}${options.unit ?? ''}`)
					),
			notice: controls.Notice,
			numberTile: (h, options) => {
				const line = numberTileLine(options)
				return h.view
					.style({...styles.tile, flexGrow: 1, flexShrink: 1})
					.children(
						h.text.style(styles.tileLabel).children(options.label),
						h.text
							.style({...styles.tileValue, fontVariant: FIGURES})
							.children(
								Boolean.match(options.value === undefined, {
									onFalse: () => String.trim(`${options.value} ${options.unit ?? ''}`),
									onTrue: Function.constant('—')
								})
							),
						line !== undefined && Caption(h, line),
						options.value !== undefined && options.progress !== undefined && Bar(h, options.progress),
						options.value !== undefined && options.trend !== undefined && Sparkline(h, options.trend, scheme)
					)
			},
			paragraph: (h, text, alert) => {
				const paragraph = h.text.style(styles.body).children(text)
				if (alert === true) return paragraph.prop('accessibilityRole', 'alert')
				return paragraph
			},
			regularSheetHeight: 0.58,
			row: (h, hue, row) => {
				const system = appearance.system
				if (system === undefined || row.actions === undefined) return Row(h, row, hue, scheme)
				if (row.actions.swipe !== undefined) return Row(h, row, hue, scheme, undefined, system)
				// Give the menu its row's width without bounding the height of wrapped titles.
				return Measured(h, {
					key: row.item.id,
					view: size =>
						size
							.measure(h.view, 'layout')
							.children(
								size.width > 0 && systemRow(h, system, Row(h, row, hue, scheme, 'menu'), row, false, size.width)
							)
				})
			},
			rowWithAction: (h, id, row, action) =>
				h.view
					.key(id)
					.style({alignItems: 'center', flexDirection: 'row', gap: 4})
					.children(h.view.style({flex: 1}).children(row), action),
			section: (h, title, content) =>
				h.view.children(
					Boolean.match(title === '', {
						onFalse: () => h.text.style(styles.groupHeading).prop('accessibilityRole', 'header').children(title),
						onTrue: () => h.view.style({height: 10})
					}),
					Card(h, [content], scheme)
				),
			skeleton: h => DetailSkeleton(h, scheme),
			sparkline: (h, options) => Sparkline(h, options, scheme),
			stacked: (h, options) => Stacked(h, options, scheme),
			status: (h, options) => {
				const color = pipe(
					Match.value(options.tone),
					Match.when('identity', () => palette.accent[options.hue ?? appearance.hue]),
					Match.orElse(kind => palette[kind])
				)
				return h.view
					.style({
						alignItems: 'center',
						flexDirection: 'row',
						gap: 6,
						...(options.presentation === 'pill' && styles.pill)
					})
					.children(
						h.view.style({...styles.dot, backgroundColor: color}),
						h.text.style({...styles.line, color}).children(options.label)
					)
			},
			text: (h, style, text) => h.text.style(nativeStyle(scheme, style)).children(text),
			textField: (h, options) =>
				h.view.children(
					h.text.style(styles.body).children(options.label),
					options
						.input(h.input, 'input')
						.style({...styles.body, ...styles.field, backgroundColor: palette.raised})
						.prop('accessibilityLabel', options.label)
						.prop('autoCapitalize', 'none')
						.prop('autoCorrect', false)
						.prop('editable', !options.disabled)
						.prop('placeholderTextColor', palette.quiet)
						.placeholder(options.placeholder)
						.value(options.value)
				),
			view: (h, options, children) => {
				const view = Option.match(Option.fromUndefinedOr(options.key), {
					onNone: () => h.view,
					onSome: key => h.view.key(key)
				})
				return Option.match(Option.fromUndefinedOr(options.style), {
					onNone: () => view.children(...children),
					onSome: style => view.style(nativeStyle(scheme, style)).children(...children)
				})
			}
		},
		palette.accent[appearance.hue]
	)
}
