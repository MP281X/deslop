import {Array, String, Schema, Boolean, Effect, Match, Function, MutableRef, Number, Option, Filter, pipe} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import {Html} from 'effect/ui/html'

import {History, Sparkline, Stacked} from './chart.ts'
import {
	Card,
	ControlButton,
	DetailSkeleton,
	Icon,
	Layout,
	ListDetail,
	Notice,
	Segmented,
	workbenchStyles,
	webStyle
} from './design.ts'
import {Row} from './menu.ts'
import {actionLabel} from './status.ts'

import {chipImageSize, keyed, numberTileLine, withHue} from '#src/shared/components.ts'
import type {Components, ImageOptions} from '#src/shared/components.ts'
import type {
	Absent,
	ButtonOptions,
	PaneLeaf,
	StatusOptions,
	ToolbarAction,
	ToolbarMenuItem,
	ToolbarOptions
} from '#src/shared/model.ts'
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
			.children(actionLabel(options.label)),
		options.key
	)
}

export function ArticleActions<M>(h: Html.H<M>, actions: readonly ToolbarAction[], choose: ToolbarOptions['choose']) {
	const [ordinary, destructive] = pipe(
		actions,
		Array.flatMap(action => action.menu ?? [{...action, destructive: false}]),
		Array.partition(Filter.fromPredicate(item => item.destructive !== true))
	)
	return h.div
		.class('design-toolbar design-article-actions')
		.attrs({'aria-label': 'Note actions', role: 'group'})
		.children(
			Array.map([...ordinary, ...destructive], item =>
				choose(
					ControlButton(h, item.disabled, item.destructive)
						.key(item.id)
						.children(
							pipe(
								Match.value(item),
								Match.when({destructive: true}, () =>
									h
										.el('svg')
										.attrs({
											'aria-hidden': 'true',
											fill: 'none',
											height: '14',
											stroke: 'currentColor',
											viewBox: '0 0 16 16',
											width: '14'
										})
										.children(h.el('path').attr('d', 'M2 4h12M6 4V2h4v2M4 4l1 10h6l1-10M7 6v6m2-6v6'))
								),
								Match.when({id: 'open-link'}, () => Icon(h, 'link', 14)),
								Match.orElse(action => Icon(h, action.symbol ?? 'arrow.clockwise', 14))
							),
							item.label
						),
					'click',
					() => item.id
				)
			)
		)
}

export function ProcessTable<M>(
	h: Html.H<M>,
	rows: readonly {
		id: string
		depth?: number | Absent
		title: string
		line: string
		memory: string
		cpu: string
		trend: PaneLeaf<View.Input<M>>
	}[]
) {
	return h.table.class('design-process-table').children(
		h.thead.children(
			h.tr.children(
				Array.map(['Process', 'Memory', 'CPU', 'Trend'], label => h.th.key(label).attr('scope', 'col').children(label))
			)
		),
		h.tbody.children(
			Array.map(rows, row =>
				h.tr.key(row.id).children(
					h.th
						.attr('scope', 'row')
						.style({paddingInlineStart: `${8 + (row.depth ?? 0) * 8}px`})
						.children(row.title, h.small.children(row.line)),
					h.td.children(row.memory),
					h.td.children(row.cpu),
					h.td.children(row.trend)
				)
			)
		)
	)
}

export function FactStrip<M>(
	h: Html.H<M>,
	facts: readonly {label: string; value: string}[],
	reach: readonly ToolbarMenuItem[],
	choose: ToolbarOptions['choose']
) {
	return h.dl.class('design-fact-strip').children(
		Array.map(facts, fact => h.div.key(fact.label).children(h.dt.children(fact.label), h.dd.children(fact.value))),
		Array.isReadonlyArrayNonEmpty(reach) &&
			h.div.children(h.dt.children('Reach'), h.dd.children(Segmented(h, 'Reach', reach, choose)))
	)
}

export function NamedActions<M>(h: Html.H<M>, items: readonly ToolbarMenuItem[], choose: ToolbarOptions['choose']) {
	return h.div
		.class('design-step-actions')
		.children(
			Array.map(items, item =>
				choose(ControlButton(h, item.disabled).key(item.id).children(item.label), 'click', () => item.id)
			)
		)
}

export function MachineTable<M>(
	h: Html.H<M>,
	charts: readonly PaneLeaf<View.Input<M>>[],
	figures: readonly {label: string; value: string}[],
	range: string
) {
	return h.div.class('design-machine').children(
		h.div
			.class('design-machine-charts')
			.children(
				Array.map(figures, (figure, index) =>
					h.section
						.key(figure.label)
						.children(h.header.children(h.b.children(figure.label), h.strong.children(figure.value)), charts[index])
				)
			),
		h.div
			.class('design-workload-columns')
			.attr('aria-hidden', 'true')
			.children(
				Array.map(['Workload', 'Port or site', 'Memory', 'CPU', `CPU · ${range}`], title =>
					h.span.key(title).children(title)
				)
			)
	)
}

function Caption<M>(h: Html.H<M>, text: string) {
	return h.p.class('design-caption').children(text)
}

function Fact<M>(h: Html.H<M>, label: string, value: View.Input<M>) {
	return h.div.key(label).children(h.dt.class('design-caption').children(label), h.dd.children(value))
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

function Bar<M>(h: Html.H<M>, proportion: number) {
	return h.span
		.class('design-bar')
		.attr('aria-hidden', 'true')
		.children(h.span.style({width: `${Number.clamp(proportion, {maximum: 100, minimum: 0})}%`}))
}

function Status<M>(h: Html.H<M>, options: StatusOptions, hue: Hue) {
	const tone = pipe(
		Match.value(options.tone),
		Match.when('identity', () => colors.accent[options.hue ?? hue]),
		Match.orElse(kind => colors[kind])
	)
	return h.span
		.class(
			Boolean.match(options.presentation === 'pill', {
				onFalse: Function.constant('design-status'),
				onTrue: Function.constant('design-status design-status-pill')
			})
		)
		.style({'--design-status-tone': tone})
		.children(
			(options.tone === 'warning' || options.tone === 'error') &&
				h.span.style({...webStyle(workbenchStyles.dot), backgroundColor: tone}).attr('aria-hidden', 'true'),
			options.label
		)
}

// A log's own box grows with its text; the nearest box that scrolls it is the one to keep at the end.
function scrollerOf(box: HTMLElement): HTMLElement {
	if (box.parentElement === null) return box
	const overflow = getComputedStyle(box.parentElement).overflowY
	if (overflow === 'auto' || overflow === 'scroll') return box.parentElement
	return scrollerOf(box.parentElement)
}

// A log opens at its newest line and follows new ones until the reader scrolls away from the end.
const FollowLogs = Mount.make('FollowDesignLogs', {}, (node: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				const element = node
				const follow = MutableRef.make(true)
				const scroller = scrollerOf(element)
				function end() {
					scroller.scrollTop = scroller.scrollHeight
				}
				function scrolled() {
					MutableRef.set(follow, scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 8)
				}
				const observer = new MutationObserver(() => {
					if (MutableRef.get(follow)) end()
				})
				observer.observe(element, {characterData: true, childList: true, subtree: true})
				scroller.addEventListener('scroll', scrolled, {passive: true})
				end()
				return () => {
					observer.disconnect()
					scroller.removeEventListener('scroll', scrolled)
				}
			}),
			() => Effect.never,
			cleanup => Effect.sync(cleanup)
		),
		Component.noop
	)
)

export function readLayouts<M>(
	stale: boolean
): Pick<ReturnType<typeof webComponents<M>>, 'layout'> & Pick<ReturnType<typeof webComponents<M>>, 'listDetail'> {
	return {
		layout: (h, options) => Layout(h, {...options, title: options.title ?? document.title}, stale),
		listDetail: (h, options) => ListDetail(h, {...options, stale})
	}
}

// The drawing for one app: its hue tints the glyph chips and the chart.
export function webComponents<M>(appearance: {
	hue: Hue
}): Components<Html.H<M>, PaneLeaf<View.Input<M>>, View.Content<M>> {
	return withHue<Html.H<M>, PaneLeaf<View.Input<M>>, View.Content<M>>(
		{
			bar: Bar,
			button: Button,
			caption: Caption,
			chip: (h, hue, options) => {
				const size = options.size ?? 36
				const glyph = Boolean.match(options.problem === true, {onFalse: () => hue, onTrue: () => colors.error})
				const background = Boolean.match(options.symbol === undefined, {
					onFalse: () => `color-mix(in srgb, ${glyph} 22%, transparent)`,
					onTrue: () => colors.raised
				})
				const foreground = Boolean.match(options.symbol === undefined, {onFalse: () => glyph, onTrue: () => colors.ink})
				return h.span
					.class('design-chip')
					.attr('aria-hidden', 'true')
					.style({
						...webStyle(workbenchStyles.chip),
						backgroundColor: background,
						border: `1px solid ${colors.rule}`,
						boxSizing: 'border-box',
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
			},
			empty: (h, options) => {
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
					options.mark !== '' && Image(h, {pixel: true, size: 96, source: options.mark}),
					options.title !== undefined && h.strong.style(webStyle(workbenchStyles.heading)).children(options.title),
					h.span.style(webStyle(workbenchStyles.emptyLine)).children(options.line)
				]
				if (options.press === undefined) return h.div.style(style).children(...content)
				return options
					.press(h.button.class('design-empty').attr('type', 'button'), 'click')
					.style(style)
					.children(...content)
			},
			facts: (h, options) => [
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
			],
			figures: (h, values) =>
				h.div
					.class('design-plot-data')
					.children(
						Array.map(values, item =>
							h.div
								.key(item.label)
								.children(h.strong.children(item.value), h.span.class('design-caption').children(item.label))
						)
					),
			form: (h, id, submit, children) =>
				submit(h.form, 'submit')
					.attr('id', id)
					.children(...children),
			headline: (h, options) =>
				h.div
					.style({alignItems: 'center', display: 'flex', gap: '14px', overflowWrap: 'anywhere'})
					.children(
						options.lead,
						h.div
							.style(webStyle(workbenchStyles.lead))
							.children(
								h.h1
									.style({...webStyle(workbenchStyles.headline), ...webStyle(workbenchStyles.titleLine), margin: '0'})
									.children(
										options.dot !== undefined &&
											h.span.style({...webStyle(workbenchStyles.dot), backgroundColor: colors[options.dot]}),
										options.title
									),
								options.line !== undefined &&
									h.p.style({...webStyle(workbenchStyles.figure), margin: '0'}).children(options.line)
							)
					),
			history: History,
			image: Image,
			...readLayouts<M>(false),
			logs: (h, text) => h.pre.class('design-logs').attr('tabindex', '0').onMount(FollowLogs({})).children(text),
			message: (h, text, actions) =>
				h.div
					.style({alignItems: 'flex-start', display: 'flex', flexDirection: 'column', gap: '8px', padding: '20px'})
					.children(h.p.attr('role', 'status').style({margin: '0'}).children(text), ...actions),
			metric: (h, options) => {
				const trend = options.trend !== undefined && Sparkline(h, options.trend)
				const figures = String.split(options.value, '\n')
				const value = h.span.class('design-metric-value').children(
					Array.map(figures, (figure, index) => h.span.key(`${index}`).children(figure)),
					options.unit
				)
				const metric = h.span.style({...webStyle(workbenchStyles.figure), fontVariantNumeric: 'tabular-nums'})
				if (options.wide !== undefined && options.leading === undefined && trend !== false) {
					return metric
						.class('design-metric design-fit-metric')
						.children(h.span.class('design-fit-trend').children(trend), value)
				}
				return metric.class('design-metric').children(options.leading, trend, value)
			},
			notice: Notice,
			numberTile: (h, options) => {
				const line = numberTileLine(options)
				return h.div
					.class('design-number-tile')
					.style(webStyle(workbenchStyles.tile))
					.children(
						h.span.style(webStyle(workbenchStyles.tileLabel)).children(options.label),
						h.strong
							.style(webStyle(workbenchStyles.tileValue))
							.children(
								options.value ?? '—',
								options.value !== undefined &&
									options.unit !== undefined &&
									h.span.class('design-tile-unit').children(options.unit)
							),
						line !== undefined && Caption(h, line),
						options.value !== undefined && options.trend !== undefined && Sparkline(h, options.trend),
						options.value !== undefined && options.progress !== undefined && Bar(h, options.progress)
					)
			},
			paragraph: (h, text, alert) =>
				h.p
					.attr(
						'role',
						Boolean.match(alert === true, {onFalse: Function.constUndefined, onTrue: Function.constant('alert')})
					)
					.children(text),
			row: (h, hue, row) => Row(h, row, hue, (host, status) => Status(host, status, appearance.hue)),
			rowWithAction: (h, id, row, action) => h.div.key(id).class('design-row-action').children(row, action),
			section: (h, title, content) =>
				h.div.children(
					Boolean.match(title === '', {
						onFalse: () => h.h2.style({...webStyle(workbenchStyles.groupHeading), margin: '0'}).children(title),
						onTrue: () => h.div.style({height: '10px'})
					}),
					Card(h, content)
				),
			skeleton: DetailSkeleton,
			sparkline: Sparkline,
			stacked: Stacked,
			status: (h, status) => Status(h, status, appearance.hue),
			text: (h, style, text) => h.span.style(webStyle(style)).children(text),
			textField: (h, options) =>
				h.label
					.style(webStyle(workbenchStyles.body))
					.children(
						options.label,
						options
							.input(h.input, 'input')
							.class('design-field')
							.style(webStyle(workbenchStyles.field))
							.attrs({
								autocapitalize: 'none',
								autocomplete: 'off',
								inputmode: options.keyboard,
								placeholder: options.placeholder,
								spellcheck: 'false',
								type: 'text'
							})
							.value(options.value)
							.disabled(options.disabled)
					),
			view: (h, options, children) => {
				const element = Option.match(Option.fromUndefinedOr(options.key), {
					onNone: () => h.div,
					onSome: key => h.div.key(key)
				}).attr(
					'aria-hidden',
					Boolean.match(options.decorative === true, {
						onFalse: Function.constUndefined,
						onTrue: Function.constant('true')
					})
				)
				return Option.match(Option.fromUndefinedOr(options.style), {
					onNone: () => element.children(...children),
					onSome: style => element.style(webStyle(style)).children(...children)
				})
			}
		},
		colors.accent[appearance.hue]
	)
}

const PictureMessage = UiSchema.TaggedEnum({Failed: {}, Retry: {}})

// A note's picture, which offers a retry when it cannot load: the attempt keys the image, so a retry asks again.
export const Picture = Html.component({
	message: PictureMessage,
	model: Schema.Struct({attempt: Schema.Int, failed: Schema.Boolean}),
	name: 'ArticlePicture',
	props: Schema.Struct({label: Schema.String, path: Schema.String})
}).make({
	init: () => ({attempt: 0, failed: false}),
	update: {Failed: $ => $.evolve({failed: true}), Retry: $ => $.evolve({attempt: $.model.attempt + 1, failed: false})},
	view: (h, model) => {
		if (model.failed) {
			return h.button
				.attr('type', 'button')
				.class('design-button design-picture-retry')
				.on('click', PictureMessage.Retry())
				.attr('aria-label', 'Retry picture')
				.children('Retry')
		}
		return h.img
			.key(`${model.attempt}`)
			.attrs({alt: h.props.label, loading: 'lazy', src: h.props.path})
			.on('error', PictureMessage.Failed())
	}
})
