import type {View} from '@effect/ui'
import type {Html} from '@effect/ui/html'

import {Array, Boolean, Function, Number, Option} from 'effect'

import {History, Sparkline} from './chart.ts'
import {Card, ControlButton, DetailSkeleton, Icon, Layout, ListDetail, Notice, styles, webStyle} from './design.ts'
import {Row} from './menu.ts'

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
import type {ButtonOptions, FactsOptions, Figure, PaneLeaf, Press, StatusOptions} from '#src/shared/model.ts'
import {colors} from '#src/shared/styles.ts'
import type {Hue} from '#src/shared/styles.ts'

function Button<M>(h: Html.H<M>, options: ButtonOptions) {
	const control = ControlButton(h, options.disabled, options.destructive)

	return keyed(
		Option.match(Option.fromUndefinedOr(options.form), {
			onNone: () => options.press(control, 'click'),
			onSome: form => control.attrs({form, type: 'submit'})
		})
			.attr('aria-label', options.description)
			.children(options.label),
		options.key
	)
}

function Message<M>(h: Html.H<M>, text: string, actions: readonly View.Input<M>[]) {
	return h.div
		.style({alignItems: 'flex-start', display: 'flex', flexDirection: 'column', gap: '8px', padding: '20px'})
		.children(h.p.attr('role', 'status').style({margin: '0'}).children(text), ...actions)
}

function Headline<M>(h: Html.H<M>, options: HeadlineOptions<View.Input<M>>) {
	return h.div
		.style({alignItems: 'center', display: 'flex', gap: '14px', overflowWrap: 'anywhere'})
		.children(
			options.lead,
			h.div
				.style(webStyle(styles.lead))
				.children(
					h.h1
						.style({...webStyle(styles.headline), ...webStyle(styles.titleLine), margin: '0'})
						.children(
							options.dot !== undefined &&
								h.span.style({...webStyle(styles.dot), backgroundColor: colors[options.dot]}),
							options.title
						),
					options.line !== undefined && h.p.style({...webStyle(styles.figure), margin: '0'}).children(options.line)
				)
		)
}

function Caption<M>(h: Html.H<M>, text: string) {
	return h.p.class('design-caption').children(text)
}

function Figures<M>(h: Html.H<M>, values: readonly Figure[]) {
	return h.div
		.class('design-plot-data')
		.children(
			Array.map(values, item =>
				h.div
					.key(item.label)
					.children(h.strong.children(item.value), h.span.class('design-caption').children(item.label))
			)
		)
}

function Fact<M>(h: Html.H<M>, label: string, value: View.Input<M>) {
	return h.div.key(label).children(h.dt.class('design-caption').children(label), h.dd.children(value))
}

function Facts<M>(h: Html.H<M>, options: FactsOptions) {
	return [
		h.dl.class('design-facts').children(
			Array.map(options.values, fact => Fact(h, fact.label, fact.value)),
			options.choices !== undefined &&
				Fact(
					h,
					options.choices.label,
					h.span.children(
						Array.map(options.choices.items, item =>
							Option.match(Option.fromUndefinedOr(item.press), {
								onNone: () => h.span.key(item.id).children(item.label, ' '),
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
		)
	]
}

function Box<M>(h: Html.H<M>, options: ViewOptions, children: readonly View.Input<M>[]) {
	const element = Option.match(Option.fromUndefinedOr(options.key), {
		onNone: () => h.div,
		onSome: key => h.div.key(key)
	}).attr(
		'aria-hidden',
		Boolean.match(options.decorative === true, {onFalse: Function.constUndefined, onTrue: Function.constant('true')})
	)
	return Option.match(Option.fromUndefinedOr(options.style), {
		onNone: () => element.children(...children),
		onSome: style => element.style(webStyle(style)).children(...children)
	})
}

function Text<M>(h: Html.H<M>, style: TextStyle, text: string) {
	return h.span.style(webStyle(style)).children(text)
}

function Image<M>(h: Html.H<M>, options: ImageOptions) {
	return h.img
		.attrs({alt: '', src: options.source})
		.style({
			display: 'block',
			height: `${options.size}px`,
			imageRendering: Boolean.match(options.pixel, {
				onFalse: Function.constUndefined,
				onTrue: Function.constant('pixelated')
			}),
			objectFit: 'contain',
			width: `${options.size}px`
		})
}

function Chip<M>(h: Html.H<M>, hue: string, options: ChipOptions) {
	const size = options.size ?? 36
	const glyph = Boolean.match(options.problem === true, {onFalse: () => hue, onTrue: () => colors.error})
	const background = Boolean.match(options.symbol === undefined, {
		onFalse: () => `color-mix(in srgb, ${glyph} 22%, transparent)`,
		onTrue: () => colors.raised
	})
	const foreground = Boolean.match(options.symbol === undefined, {onFalse: () => glyph, onTrue: () => colors.ink})
	return h.span
		.attr('aria-hidden', 'true')
		.style({
			...webStyle(styles.chip),
			backgroundColor: background,
			borderRadius: `${Number.round(size / 4, 0)}px`,
			color: foreground,
			fontSize: `${Number.round(size * 0.4, 0)}px`,
			fontWeight: '700',
			height: `${size}px`,
			width: `${size}px`
		})
		.children(
			options.symbol !== undefined && Icon(h, options.symbol, Number.round(size / 2, 0)),
			options.image !== undefined &&
				Image(h, {
					pixel: options.image.pixel,
					size: chipImageSize(size, options.image.pixel),
					source: options.image.source
				}),
			options.text
		)
}

function Empty<M>(h: Html.H<M>, options: EmptyOptions) {
	const style = {
		alignItems: 'center',
		background: 'none',
		border: '0',
		boxSizing: 'border-box',
		color: 'inherit',
		cursor: options.press !== undefined && 'pointer',
		display: 'flex',
		flexDirection: 'column',
		font: 'inherit',
		gap: '18px',
		height: '100%',
		justifyContent: 'center',
		minHeight: '240px',
		padding: '0',
		width: '100%'
	} as const
	const content = [
		Image(h, {pixel: true, size: 96, source: options.mark}),
		h.span.style(webStyle(styles.emptyLine)).children(options.line)
	]
	if (options.press === undefined) return h.div.style(style).children(...content)
	return options
		.press(h.button.attr('type', 'button'), 'click')
		.style(style)
		.children(...content)
}

function RowWithAction<M>(h: Html.H<M>, id: string, row: View.Input<M>, action?: View.Input<M>) {
	return h.div.key(id).class('design-row-action').children(row, action)
}

function Bar<M>(h: Html.H<M>, proportion: number) {
	return h.span
		.class('design-bar')
		.attr('aria-hidden', 'true')
		.children(h.span.style({width: `${Number.clamp(proportion, {maximum: 100, minimum: 0})}%`}))
}

function Metric<M>(h: Html.H<M>, options: MetricOptions<View.Input<M>>) {
	const trend =
		options.trend !== undefined && Sparkline(h, options.trend.readings, options.trend.now, options.trend.hue)
	const value = h.span.class('design-metric-value').children(options.value, options.unit)
	const metric = h.span.style({...webStyle(styles.figure), fontVariantNumeric: 'tabular-nums'})
	if (options.wide !== undefined && options.leading === undefined && trend !== false) {
		return metric
			.class('design-metric design-fit-metric')
			.children(h.span.class('design-fit-trend').children(trend), value)
	}
	return metric.class('design-metric').children(options.leading, trend, value)
}

function NumberTile<M>(h: Html.H<M>, options: NumberTileOptions) {
	const line = numberTileLine(options)
	return h.div
		.class('design-number-tile')
		.style(webStyle(styles.tile))
		.children(
			h.span.style(webStyle(styles.tileLabel)).children(options.label),
			h.strong
				.style(webStyle(styles.tileValue))
				.children(
					options.value ?? '—',
					options.value !== undefined &&
						options.unit !== undefined &&
						h.span.class('design-tile-unit').children(options.unit)
				),
			line !== undefined && Caption(h, line),
			options.value !== undefined &&
				options.trend !== undefined &&
				Sparkline(h, options.trend.readings, options.trend.now, options.trend.hue),
			options.value !== undefined && options.progress !== undefined && Bar(h, options.progress)
		)
}

function statusColor(tone: StatusOptions['tone'], hue: Hue) {
	if (tone === 'identity') return colors.accent[hue]
	return colors[tone]
}

function Status<M>(h: Html.H<M>, options: StatusOptions, hue: Hue) {
	const tone = statusColor(options.tone, options.hue ?? hue)
	return h.span
		.class(
			Boolean.match(options.presentation === 'pill', {
				onFalse: Function.constant('design-status'),
				onTrue: Function.constant('design-status design-status-pill')
			})
		)
		.style({'--design-status-tone': tone})
		.children(h.span.style({...webStyle(styles.dot), backgroundColor: tone}).attr('aria-hidden', 'true'), options.label)
}

function Section<M>(h: Html.H<M>, title: string, content: View.Input<M>) {
	return h.div.children(
		Boolean.match(title === '', {
			onFalse: () => h.h2.style({...webStyle(styles.groupHeading), margin: '0'}).children(title),
			onTrue: () => h.div.style({height: '10px'})
		}),
		Card(h, content)
	)
}

function Form<M>(h: Html.H<M>, id: string, submit: Press, children: readonly View.Input<M>[]) {
	return submit(h.form, 'submit')
		.attr('id', id)
		.children(...children)
}

function Paragraph<M>(h: Html.H<M>, text: string, alert?: boolean) {
	return h.p
		.attr('role', Boolean.match(alert === true, {onFalse: Function.constUndefined, onTrue: Function.constant('alert')}))
		.children(text)
}

function Logs<M>(h: Html.H<M>, text: string) {
	return h.pre.class('design-logs').attr('tabindex', '0').children(text)
}

function TextField<M>(h: Html.H<M>, options: FieldOptions) {
	return h.label
		.style(webStyle(styles.body))
		.children(
			options.label,
			options
				.input(h.input, 'input')
				.class('design-field')
				.style(webStyle(styles.field))
				.attrs({
					autocapitalize: 'none',
					autocomplete: 'off',
					placeholder: options.placeholder,
					spellcheck: 'false',
					type: 'text'
				})
				.value(options.value)
				.disabled(options.disabled)
		)
}

// The drawing for one app: its hue tints the glyph chips and the chart.
export function webComponents<M>(options: {hue: Hue}): Components<Html.H<M>, PaneLeaf<View.Input<M>>, View.Content<M>> {
	return withHue<Html.H<M>, PaneLeaf<View.Input<M>>, View.Content<M>>(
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
			history: History,
			image: Image,
			layout: Layout,
			listDetail: ListDetail,
			logs: Logs,
			message: Message,
			metric: Metric,
			notice: Notice,
			numberTile: NumberTile,
			paragraph: Paragraph,
			row: (h, hue, row) => Row(h, row, hue, (host, status) => Status(host, status, options.hue)),
			rowWithAction: RowWithAction,
			section: Section,
			skeleton: DetailSkeleton,
			sparkline: Sparkline,
			status: (h, status) => Status(h, status, options.hue),
			text: Text,
			textField: TextField,
			view: Box
		},
		colors.accent[options.hue]
	)
}
