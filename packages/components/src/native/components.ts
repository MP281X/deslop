import type {View} from '@effect/ui'
import type {Native} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Function, Number, Option, String} from 'effect'

import {History, Sparkline, Stacked} from './chart.ts'
import {Card, DetailSkeleton, Layout, ListDetail, Measured, nativeControls} from './design.ts'
import {systemRow} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {NativeImage} from './host.ts'
import {Row} from './swipe.ts'
import {symbols} from './symbols.gen.ts'
import {nativeStyle, nativeStyles} from './theme.ts'

import {chipImageSize, keyed, numberTileLine, withHue} from '#src/shared/components.ts'
import type {
	ChipOptions,
	Components,
	EmptyOptions,
	FieldOptions,
	HeadlineOptions,
	ImageOptions,
	MetricOptions,
	NumberTileOptions,
	TextStyle,
	ViewOptions
} from '#src/shared/components.ts'
import type {
	ButtonOptions,
	FactsOptions,
	Figure,
	PaneLeaf,
	Press,
	RowOptions,
	StatusOptions
} from '#src/shared/model.ts'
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

	function Message(h: Native.H<M>, text: string, actions: readonly Native.NoTextInput<M>[]) {
		return h.view
			.style({
				alignItems: 'flex-start',
				backgroundColor: palette.canvas,
				flex: 1,
				gap: 8,
				justifyContent: 'center',
				padding: 20
			})
			.children(h.text.style(styles.body).children(text), ...actions)
	}

	function Headline(h: Native.H<M>, options: HeadlineOptions<Native.NoTextInput<M>>) {
		return h.view.style({alignItems: 'center', flexDirection: 'row', gap: 14}).children(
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
		)
	}

	function Caption(h: Native.H<M>, text: string) {
		return h.text.style(styles.line).children(text)
	}

	function Figures(h: Native.H<M>, values: readonly Figure[]) {
		return h.view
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
			)
	}

	function Fact(h: Native.H<M>, label: string, value: string) {
		return h.view
			.key(label)
			.style({alignItems: 'center', flexDirection: 'row', gap: 8, justifyContent: 'space-between'})
			.children(
				h.text.style(styles.line).children(label),
				h.text
					.style({...styles.line, color: palette.ink, flexShrink: 1, fontVariant: FIGURES, textAlign: 'right'})
					.children(value)
			)
	}

	function Facts(h: Native.H<M>, options: FactsOptions) {
		return [
			...Array.map(options.values, fact => Fact(h, fact.label, fact.value)),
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
		]
	}

	function Box(h: Native.H<M>, options: ViewOptions, children: readonly Native.NoTextInput<M>[]) {
		const view = Option.match(Option.fromUndefinedOr(options.key), {
			onNone: () => h.view,
			onSome: key => h.view.key(key)
		})
		return Option.match(Option.fromUndefinedOr(options.style), {
			onNone: () => view.children(...children),
			onSome: style => view.style(nativeStyle(scheme, style)).children(...children)
		})
	}

	function Text(h: Native.H<M>, style: TextStyle, text: string) {
		return h.text.style(nativeStyle(scheme, style)).children(text)
	}

	function Image(_h: Native.H<M>, options: ImageOptions) {
		return NativeImage<M>()
			.style({height: options.size, width: options.size})
			.prop('resizeMode', 'contain')
			.prop('source', [{height: options.size, scale: 1, uri: options.source, width: options.size}])
	}

	function Chip(h: Native.H<M>, accent: string, options: ChipOptions) {
		const size = options.size ?? 36
		const glyph = Boolean.match(options.problem === true, {onFalse: () => accent, onTrue: () => palette.error})
		const background = Boolean.match(options.symbol === undefined, {
			onFalse: () => `${glyph}38`,
			onTrue: () => palette.raised
		})
		const foreground = Boolean.match(options.symbol === undefined, {onFalse: () => glyph, onTrue: () => palette.ink})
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
	}

	function Empty(h: Native.H<M>, options: EmptyOptions) {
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
	}

	function drawRow(h: Native.H<M>, hue: string, row: RowOptions<Native.NoTextInput<M>>) {
		const system = appearance.system
		if (system === undefined || row.actions === undefined) return Row(h, row, hue, scheme)
		if (row.actions.swipe !== undefined) return Row(h, row, hue, scheme, undefined, system)
		// Give the menu its row's width without bounding the height of wrapped titles.
		return Measured(h, {
			key: row.item.id,
			view: size =>
				size
					.measure(h.view, 'layout')
					.children(size.width > 0 && systemRow(h, system, Row(h, row, hue, scheme, 'menu'), row, false, size.width))
		})
	}

	function RowWithAction(h: Native.H<M>, id: string, row: Native.NoTextInput<M>, action?: Native.NoTextInput<M>) {
		return h.view
			.key(id)
			.style({alignItems: 'center', flexDirection: 'row', gap: 4})
			.children(h.view.style({flex: 1}).children(row), action)
	}

	function Bar(h: Native.H<M>, proportion: number) {
		return h.view
			.style({backgroundColor: palette.rule, borderRadius: 2, height: 4, width: 40})
			.children(h.view.style({backgroundColor: styles.line.color, borderRadius: 2, height: 4, width: `${proportion}%`}))
	}

	function Metric(h: Native.H<M>, options: MetricOptions<Native.NoTextInput<M>>) {
		return h.view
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
			)
	}

	function NumberTile(h: Native.H<M>, options: NumberTileOptions) {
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
	}

	function statusColor(tone: StatusOptions['tone'], hue: Hue) {
		if (tone === 'identity') return palette.accent[hue]
		return palette[tone]
	}

	function Status(h: Native.H<M>, options: StatusOptions) {
		const color = statusColor(options.tone, options.hue ?? appearance.hue)
		return h.view
			.style({alignItems: 'center', flexDirection: 'row', gap: 6, ...(options.presentation === 'pill' && styles.pill)})
			.children(
				h.view.style({...styles.dot, backgroundColor: color}),
				h.text.style({...styles.line, color}).children(options.label)
			)
	}

	function Section(h: Native.H<M>, title: string, content: Native.NoTextInput<M>) {
		return h.view.children(
			Boolean.match(title === '', {
				onFalse: () => h.text.style(styles.groupHeading).prop('accessibilityRole', 'header').children(title),
				onTrue: () => h.view.style({height: 10})
			}),
			Card(h, [content], scheme)
		)
	}

	function Form(h: Native.H<M>, _id: string, _submit: Press, children: readonly Native.NoTextInput<M>[]) {
		return h.view.style({gap: 8}).children(...children)
	}

	function Paragraph(h: Native.H<M>, text: string, alert?: boolean) {
		const paragraph = h.text.style(styles.body).children(text)
		if (alert === true) return paragraph.prop('accessibilityRole', 'alert')
		return paragraph
	}

	function Logs(h: Native.H<M>, text: string) {
		return h.text.style({...styles.body, fontFamily: 'ui-monospace', fontSize: 12, lineHeight: 17}).children(text)
	}

	function TextField(h: Native.H<M>, options: FieldOptions) {
		return h.view.children(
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
		)
	}

	return withHue<Native.H<M>, PaneLeaf<Native.NoTextInput<M>>, View.Content<M>>(
		{
			bar: Bar,
			button: Button,
			caption: Caption,
			chip: Chip,
			empty: Empty,
			facts: Facts,
			figures: Figures,
			form: Form,
			headline: Headline,
			history: (h, hue, options) => History(h, hue, options, scheme),
			image: Image,
			layout: (h, options) => Layout(h, options, scheme),
			listDetail: (h, options) => ListDetail(h, options, scheme),
			logs: Logs,
			message: Message,
			metric: Metric,
			notice: controls.Notice,
			numberTile: NumberTile,
			paragraph: Paragraph,
			regularSheetHeight: 0.58,
			row: drawRow,
			rowWithAction: RowWithAction,
			section: Section,
			skeleton: h => DetailSkeleton(h, scheme),
			sparkline: (h, options) => Sparkline(h, options, scheme),
			stacked: (h, options) => Stacked(h, options, scheme),
			status: Status,
			text: Text,
			textField: TextField,
			view: Box
		},
		palette.accent[appearance.hue]
	)
}
