import './row.css'

import {Array, Number, Option, Predicate, String} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {RowLink} from './menu.ts'
import errorGlyph from './states/error.svg'
import healthyGlyph from './states/healthy.svg'
import inactiveGlyph from './states/inactive.svg'
import newGlyph from './states/new.svg'
import progressGlyph from './states/progress.svg'
import scheduledGlyph from './states/scheduled.svg'
import warningGlyph from './states/warning.svg'
import {Icon, embedded} from './style.ts'
import {visuallyHidden} from './styles.ts'

import type {Figure} from '#src/shared/format.ts'
import type {InkedBrand, State, Tone} from '#src/shared/tokens.ts'
import {brandInk, colors, stateTone} from '#src/shared/tokens.ts'

// Each state's glyph: a tinted shape under its stroke, so the colour never stands alone. The iPhone draws the same states with `STATE_SYMBOLS`.
const STATE_GLYPHS = {
	error: errorGlyph,
	healthy: healthyGlyph,
	inactive: inactiveGlyph,
	new: newGlyph,
	progress: progressGlyph,
	scheduled: scheduledGlyph,
	warning: warningGlyph
} satisfies Record<State, string>

export function stateMark<M>(h: Html.H<M>, state: State) {
	return h.span
		.attr('aria-hidden', 'true')
		.style({
			backgroundColor: 'currentColor',
			color: colors[stateTone(state)],
			display: 'inline-block',
			flex: 'none',
			height: '14px',
			mask: `url("${embedded(STATE_GLYPHS[state])}") center / contain no-repeat`,
			width: '14px'
		})
}
function toneStyle(tone: Tone) {
	return {color: colors[tone]}
}

// Where a row leads: its item's address, which a plain click opens in place through `open`.
export type Target<M> = {
	readonly href: string
	readonly open: (link: ReturnType<typeof RowLink<M>>) => ReturnType<typeof RowLink<M>>
}

export type TextOptions = {
	// The whole identifier, for hover, selection and copy, where `text` shows its start.
	readonly full?: string | undefined
	readonly text: string
	readonly tone?: Tone | undefined
	// A sentence, such as a rule or a log line, wraps whole instead of ellipsising.
	readonly wrap?: boolean | undefined
}

// A name or value: one line that ellipsises with the whole of it on hover, or a sentence that wraps; a shortened identifier keeps the rest for selection and copy.
function text<M>(h: Html.H<M>, name: string, options: TextOptions) {
	const full = options.full ?? options.text
	return h.span
		.class(name)
		.style(Predicate.isUndefined(options.tone) ? {} : toneStyle(options.tone))
		.attrs({
			'data-wrap': options.wrap === true ? '' : undefined,
			title: options.full ?? (options.wrap === true ? undefined : options.text)
		})
		.children(
			full === options.text || !String.startsWith(full, options.text)
				? options.text
				: h.span
						.style({userSelect: 'all'})
						.children(options.text, h.span.style(visuallyHidden).children(String.slice(full, options.text.length)))
		)
}

// The one row, composed from its parts: Root holds Content, which holds a mark, Title or Labels, Value and Status; an Action trails it.
export const Row = {
	// The row's one action, the split's small button; filled in ink when it is what the row asks for, such as Retry.
	Action: <M>(
		h: Html.H<M>,
		options: {readonly disabled?: boolean | undefined; readonly prominent?: boolean | undefined} = {}
	) =>
		h.button
			.class('split-button')
			.attrs({'data-prominent': options.prominent === true ? '' : undefined, type: 'button'})
			.disabled(options.disabled === true),
	// The row's one action as a link out, such as Open.
	ActionLink: <M>(h: Html.H<M>, options: {readonly href: string}) =>
		h.a.class('split-button').attrs({href: options.href, rel: 'noreferrer', target: '_blank'}),
	// A person's mark: their picture in a circle, or their initial where they have none.
	Avatar: <M>(h: Html.H<M>, options: {readonly initial: string; readonly url: Option.Option<string>}) =>
		h.span
			.class('design-row-avatar')
			.attr('aria-hidden', 'true')
			.children(
				Option.match(options.url, {
					onNone: () => options.initial,
					onSome: url => h.img.attrs({alt: '', referrerpolicy: 'no-referrer', src: url})
				})
			),
	// What the row says. With a target it is the link to the row's item, opened in place by a plain click through `open`, and the open item's row stands out.
	Content: <M>(
		h: Html.H<M>,
		options: {
			readonly current?: boolean | undefined
			// What VoiceOver says for a link whose parts only decorate.
			readonly label?: string | undefined
			readonly target?: Target<M> | undefined
		} = {}
	) => {
		if (Predicate.isUndefined(options.target)) return h.span.class('design-row-content')
		const current = options.current === true ? 'true' : undefined
		return options.target.open(
			RowLink(h, Option.some(options.target.href))
				.class('design-row-content')
				.attrs({'aria-current': current, 'aria-label': options.label})
		)
	},
	// The one disclosure mark on every surface: a chevron that turns down while its group is open, inside an open `details` or an expanded button.
	Disclosure: <M>(h: Html.H<M>) => h.span.class('design-disclosure').children(Icon(h, 'chevron.right', 12)),
	// What the row says as a link to a page elsewhere, which the browser opens in a new tab.
	External: <M>(h: Html.H<M>, options: {readonly href: string}) =>
		h.a.class('design-row-content').attrs({href: options.href, rel: 'noreferrer', target: '_blank'}),
	// A number with its unit in its slot, so a column's digits end on one edge.
	Figure: <M>(h: Html.H<M>, figure: Figure) =>
		h.span
			.class('design-figure')
			.attr('data-slot', figure.slot)
			.children(figure.prefix, figure.value, !String.isEmpty(figure.unit) && h.i.children(figure.unit)),
	// A name over its quiet line, as in Settings.
	Labels: <M>(h: Html.H<M>) => h.span.class('design-row-labels'),
	// The quiet line under the name, such as where a session is from.
	Line: <M>(h: Html.H<M>, options: {readonly wrap?: boolean | undefined} = {}) =>
		h.span.class('design-row-line').attr('data-wrap', options.wrap === true ? '' : undefined),
	// The parts of a wrapped line, such as a train's number and its change, each led by its separator; a part that starts a line drops its separator, so no line ends or starts on one.
	Parts: <M>(h: Html.H<M>, parts: readonly View.Input<M>[]) =>
		h.span.class('design-row-parts').children(
			Array.map(parts, (part, index) =>
				h.span
					.key(`${index}`)
					.class('design-row-part')
					.children(
						h.span
							.class('design-row-separator')
							.attr('aria-hidden', index === 0 ? 'true' : undefined)
							.children(' · '),
						part
					)
			)
		),
	// The row: one list item, a line of code or prose, dimmed while a write on it runs.
	Root: <M>(
		h: Html.H<M>,
		options: {readonly busy?: boolean | undefined; readonly code?: boolean | undefined; readonly key: string}
	) =>
		h.div
			.key(options.key)
			.class('design-row')
			.attrs({
				'aria-busy': options.busy === true ? 'true' : undefined,
				'data-code': options.code === true ? '' : undefined,
				role: 'listitem'
			}),
	State: <M>(h: Html.H<M>, state: State, label: string) =>
		Row.Status(h, {tone: stateTone(state)}).children(stateMark(h, state), h.span.children(label)),
	// A state in its colour, such as Failed, over any shared style an app gives it.
	Status: <M>(
		h: Html.H<M>,
		options: {readonly style?: Html.Style | undefined; readonly tone?: Tone | undefined} = {}
	) =>
		h.span
			.class('design-row-status')
			.style({...options.style, ...(Predicate.isUndefined(options.tone) ? {} : toneStyle(options.tone))}),
	// The name, which fills the row.
	Title: <M>(h: Html.H<M>, options: TextOptions) => text(h, 'design-row-title', options),
	// At most one number or word, trailing the name.
	Value: <M>(h: Html.H<M>, options: TextOptions) => text(h, 'design-row-value', options)
}

export type MeterOptions = {
	// A provider's share in its own colour, in place of a tone.
	readonly brand?: InkedBrand
	readonly label?: string
	// A circle this many pixels wide in place of the bar, for a share of a capacity.
	readonly ring?: number
	// The ring's line as a share of its radius, thicker for a larger ring.
	readonly thickness?: number
	readonly tone?: Tone
}

export function meter<M>(h: Html.H<M>, fraction: number, options: MeterOptions = {}) {
	const ratio = Number.clamp(fraction, {maximum: 1, minimum: 0})
	return h.span
		.class('design-meter')
		.attrs({
			'aria-hidden': Predicate.isUndefined(options.label) ? 'true' : undefined,

			'aria-label': options.label,
			'data-ring': Predicate.isUndefined(options.ring) ? undefined : '',
			role: Predicate.isUndefined(options.label) ? undefined : 'img'
		})
		.style({
			'--amount': `${ratio * 100}%`,
			'--hole': Predicate.isUndefined(options.thickness) ? undefined : `${(1 - options.thickness) * 100}%`,
			'--sliver': ratio > 0 ? '2px' : undefined,
			color: Predicate.isUndefined(options.brand) ? colors[options.tone ?? 'ink2'] : brandInk(options.brand),
			width: Predicate.isUndefined(options.ring) ? undefined : `${options.ring}px`
		})
}

// A quantity drawn and said: its bar or ring, then its number, the number over the bar where `stacked`. `width` is the number's column, as wide as its widest figure.
export function quantity<M>(
	h: Html.H<M>,
	fraction: number,
	figure: Figure,
	options: MeterOptions & {readonly stacked?: boolean; readonly width?: number} = {}
) {
	return h.span
		.class('design-quantity')
		.attrs({
			'data-ring': Predicate.isUndefined(options.ring) ? undefined : '',
			'data-stacked': options.stacked === true ? '' : undefined
		})
		.style({'--figure-width': Predicate.isUndefined(options.width) ? undefined : `${options.width}px`})
		.children(meter(h, fraction, options), Row.Figure(h, figure))
}
