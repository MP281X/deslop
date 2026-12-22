import './system.css'

import {Array, Function, Number, Option, Predicate, Schema, String, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Axis, Bars, ChartBlock, Key, Spark, Stop, Timeline, Tree, TreeRow, Waterfall} from './chart.ts'
import type {BarsOptions} from './chart.ts'
import {
	Button,
	Field,
	Form,
	IconButton,
	Input,
	Kbd,
	LinkButton,
	ToolButton,
	Menu,
	Search,
	SearchInput,
	SegmentButton,
	SegmentLink,
	Segmented,
	Toolbar
} from './controls.ts'
import {
	Block,
	BlockLabel,
	Code,
	ExternalLink,
	Facts,
	Placeholder,
	Preview,
	PreviewFrame,
	PreviewImage,
	Prose,
	ProseCode,
	ProseItem,
	ProseList,
	ProseRule,
	ProseStyled,
	ProseText,
	Readout,
	Readouts,
	Section,
	Stack,
	Wrap
} from './detail.ts'
import {Empty, Notice, Spinner, Toast, UndoToast} from './feedback.ts'
import {Icon} from './icon.ts'
import {Group, stillPalette} from './keyboard.ts'
import {bones} from './place.ts'
import {Leaf, PageStatus, Paper, Reader, ReaderPage, Scan, Scrubber, Strip, Turn} from './reader.ts'
import type {LeafSide} from './reader.ts'
import {Page, Shell, navSections} from './shell.ts'
import type {AccountOptions, NavPage, PaneOptions} from './shell.ts'
import {Avatar, Chip, Mark, Picture, meter, quantity} from './status.ts'
import {
	Cell,
	Matched,
	Meta,
	RowButton,
	RowDisclosure,
	RowExternal,
	RowMore,
	RowTarget,
	RowUnder,
	SortButton,
	Table,
	TableGroup,
	TableRow,
	Text,
	VerdictRow
} from './table.ts'
import type {Runs} from './table.ts'

import {capacityFigure} from '#src/shared/format.ts'
import {Control, Profile, SignedIn} from '#src/shared/model.ts'
import type {MenuItem, Press, SymbolName, ToolbarAction, ToolbarOptions} from '#src/shared/model.ts'
import {PaneRead, READY} from '#src/shared/panes.ts'
import {sections} from '#src/shared/sections.ts'
import {Tone} from '#src/shared/tokens.ts'
import {verdictOf} from '#src/shared/verdict.ts'
import type {Verdict} from '#src/shared/verdict.ts'

// Values that strain a primitive: an identifier with no break in it, and a sentence.
const LONG = 'deslop-scope-production-eu-central-1.internal.tailnet-2f9c.ts.net'
const SENTENCE =
	'The machine did not answer within 30 seconds after three attempts, so the last reading from 2h ago is shown until it does'
// A picture that fails to load.
const MISSING_PICTURE = '/gallery-missing-picture.png'
// A person's picture with a transparent ground, as a GitHub avatar can be: no initial may show through it.
const TRANSPARENT_PICTURE =
	"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'><circle cx='10' cy='7' r='4' fill='%238c867c'/><path d='M3 19c1-4 4-6 7-6s6 2 7 6' fill='%238c867c'/></svg>"

// A dialog's question.
const DIALOG_BODY = 'The note and its pictures are removed for good.'
// How many items make a list long.
const MANY = 12
const VARIANTS = ['primary', 'default', 'ghost', 'danger'] as const
const COLUMNS = {
	cpu: {label: 'CPU', optional: true, width: 'minmax(64px, 160px)'},
	name: {label: 'Name', width: 'minmax(0, 1fr)'},
	status: {label: 'Status', width: 'max-content'}
} as const
const PRESSES = [
	{force: 'hover', label: 'hovered'},
	{force: 'focus', label: 'focused'},
	{force: 'hover active', label: 'pressed'}
] as const satisfies readonly {readonly force: Forced; readonly label: string}[]
// The forced copy of each pseudo-class: focus within a part is the part or anything in it forced to focus.
const FORCES = [
	{forced: ":is([data-force~='focus'], :has([data-force~='focus']))", pattern: /:focus-within(?![\w-])/gu},
	{forced: "[data-force~='focus']", pattern: /:focus(?:-visible)?(?![\w-])/gu},
	{forced: "[data-force~='hover']", pattern: /:hover(?![\w-])/gu},
	{forced: "[data-force~='active']", pattern: /:active(?![\w-])/gu}
] as const
// A state the gallery draws without a pointer or keyboard: the system's own `:hover`, `:focus-visible` and `:active` rules, copied onto `[data-force~=…]` by `forcedStates`. Pressing with a mouse also hovers.
export type Forced = typeof Forced.Type
export const Forced = Schema.Literals(['hover', 'focus', 'hover active'])
// What a reader page's leaf holds in the gallery: its scan, a spinner while it loads, or Retrying once it failed.
export type LeafState = typeof LeafState.Type
export const LeafState = Schema.Literals(['drawn', 'failed', 'loading'])

const NAMED = [COLUMNS.name, COLUMNS.status] as const
// What a page offers the palette, each kind with the mark its row or action draws.
const PALETTE_ENTRIES: readonly PaletteEntryOptions[] = [
	{group: 'Matches', kind: 'Row', label: 'Scope', symbol: 'terminal'},
	{group: 'Matches', kind: 'Row', label: 'Gateway', symbol: 'terminal'},
	{group: 'Matches', kind: 'Row', label: 'nightly-backup', symbol: 'clock'},
	{group: 'Matches', kind: 'Row', label: LONG, symbol: 'terminal'},
	{group: 'Actions', kind: 'Action', label: 'Refresh', symbol: 'arrow.clockwise'},
	{group: 'Actions', kind: 'Action', label: 'Sort › By CPU'},
	{group: 'Actions', kind: 'Action', label: 'Add'},
	{group: 'Go to', kind: 'Page', label: 'Jobs', symbol: 'clock'}
]
const WAVE = Array.makeBy(60, index => Option.some(30 + 25 * Math.sin(index / 6) + (index % 7) * 3))
const ACTIONS: readonly ToolbarAction[] = [
	Control.cases.Command.make({id: 'refresh', label: 'Refresh', symbol: Option.some('arrow.clockwise')}),
	Control.cases.Command.make({destructive: true, id: 'delete', label: 'Delete', symbol: Option.some('trash')}),
	Control.cases.Command.make({id: 'add', label: 'Add', primary: true, symbol: Option.some('plus')})
]

// A picture of `width` × `height` that says its size, so a case shows how a primitive fits a picture of that shape.
function sketch(width: number, height: number, text = `${width} × ${height}`) {
	const size = Number.round(Number.min(width, height) / 6, 0)
	return `data:image/svg+xml,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#d8d4cc"/><rect x="4%" y="4%" width="92%" height="92%" fill="none" stroke="#8c867c" stroke-width="${Number.max(2, size / 12)}"/><text x="50%" y="50%" fill="#5c574f" font-family="sans-serif" font-size="${size}" text-anchor="middle" dominant-baseline="middle">${text}</text></svg>`
	)}`
}
// An entry the palette offers, with the symbol its row or action draws.
type PaletteEntryOptions = {
	readonly group: Group
	readonly kind: string
	readonly label: string
	readonly symbol?: SymbolName
}

// One labelled case: what it shows, then the primitive in it. `wide` gives it the board's whole width, as a table or a shell needs.
type CaseOptions<M> = {readonly label: string; readonly view: View.Input<M>; readonly wide?: boolean}

function cases<M>(h: Html.H<M>, label: string, items: readonly CaseOptions<M>[]) {
	return h.div
		.class('ui-gallery-cases')
		.attr('aria-label', label)
		.children(
			Array.map(items, item =>
				h.figure
					.key(item.label)
					.class('ui-gallery-case')
					.attr('data-wide', item.wide === true ? '' : undefined)
					.children(h.figcaption.children(item.label), item.view)
			)
		)
}

// A primitive's block: each state it has, then the data that strains it, then what it has no state for and why.
function primitive<M>(
	h: Html.H<M>,
	options: {
		readonly data: readonly CaseOptions<M>[]
		readonly label: string
		readonly none: string
		readonly states: readonly CaseOptions<M>[]
	}
) {
	return Block(h, {key: options.label, label: options.label}).children(
		BlockLabel(h, {label: options.label}),
		Array.isReadonlyArrayNonEmpty(options.states) && cases(h, 'States', options.states),
		Array.isReadonlyArrayNonEmpty(options.data) && cases(h, 'Data', options.data),
		h.p.class('ui-meta').children(options.none)
	)
}

function row<M>(h: Html.H<M>, ...children: View.Input<M>[]) {
	return h.div.class('ui-wrap').children(...children)
}

// Parts a primitive builds inside itself, which the gallery cannot reach, take `state` once the page is drawn: every part `target` selects.
function inside<M>(h: Html.H<M>, options: {readonly state: Forced; readonly target: string}) {
	return h.div.attrs({'data-force-state': options.state, 'data-force-target': options.target})
}

function buttons<M>(h: Html.H<M>, options: {readonly disabled?: boolean; readonly force?: Forced} = {}) {
	return row(
		h,
		...Array.map(VARIANTS, variant => {
			const label = variant === 'danger' ? 'Delete' : 'Cancel'
			return Button(h, {disabled: options.disabled, variant})
				.key(variant)
				.attr('data-force', options.force)
				.children(variant === 'primary' ? 'Add' : label)
		})
	)
}

function iconButtons<M>(h: Html.H<M>, options: {readonly disabled?: boolean; readonly force?: Forced} = {}) {
	return row(
		h,
		IconButton(h, {disabled: options.disabled, label: 'Refresh', symbol: 'arrow.clockwise'}).attr(
			'data-force',
			options.force
		),
		IconButton(h, {danger: true, disabled: options.disabled, label: 'Delete', symbol: 'trash'}).attr(
			'data-force',
			options.force
		)
	)
}

function segments<M>(h: Html.H<M>, options: {readonly force?: Forced} = {}) {
	return Segmented(h, 'Filter').children(
		SegmentButton(h, {count: 12, current: true, label: 'All'}),
		SegmentButton(h, {count: 3, current: false, label: 'Failing'}).attr('data-force', options.force)
	)
}

function segmentLinks<M>(h: Html.H<M>, options: {readonly force?: Forced} = {}) {
	return Segmented(h, 'Series').children(
		SegmentLink(h, {count: 2, current: true, href: '#one-piece', label: 'One Piece'}),
		SegmentLink(h, {current: false, href: '#berserk', label: 'Berserk'}).attr('data-force', options.force)
	)
}

function search<M>(
	h: Html.H<M>,
	options: {readonly disabled?: boolean; readonly force?: Forced; readonly value?: string}
) {
	return Search(
		h,
		SearchInput(h, {label: 'Search'}).attrs({
			'data-force': options.force,
			disabled: options.disabled === true ? '' : undefined,
			value: options.value
		}),
		{shortcut: '/'}
	)
}

function field<M>(
	h: Html.H<M>,
	id: string,
	options: {readonly disabled?: boolean; readonly error?: string; readonly force?: Forced; readonly value: string}
) {
	return Field(h, {
		control: Input(h, {id: `gallery-${id}`, invalid: String.isNonEmpty(options.error ?? '')}).attrs({
			'data-force': options.force,
			disabled: options.disabled === true ? '' : undefined,
			value: options.value
		}),
		error: options.error,
		id: `gallery-${id}`,
		label: 'Port'
	})
}

function command(
	id: string,
	label: string,
	options: {readonly destructive?: boolean; readonly disabled?: boolean} = {}
) {
	return Control.cases.Command.make({id, label, symbol: Option.some('terminal'), ...options})
}

function menu<M>(
	h: Html.H<M>,
	choose: ToolbarOptions['choose'],
	items: readonly MenuItem[],
	options: {readonly prompt?: string} = {}
) {
	return Menu(h, {choose, items, label: 'Actions', ...options})
}

type RowOptions = {
	readonly busy?: boolean
	readonly current?: boolean
	readonly force?: Forced
	readonly meta?: string
	readonly name: string
	readonly tone?: Tone
}

function tableRow<M>(h: Html.H<M>, item: RowOptions) {
	const target = RowTarget(h, {href: `#${item.name}`, open: Function.identity}, {current: item.current})
	return TableRow(h, {busy: item.busy, key: item.name}).children(
		Cell(h, COLUMNS.name, {name: true}).children(
			Mark(h, {symbol: 'terminal'}),
			target.attr('data-force', item.force).children(Text(h, {text: item.name})),
			Meta(h, item.meta ?? '')
		),
		Cell(h, COLUMNS.status).children(
			Option.getOrUndefined(Option.map(Option.fromUndefinedOr(item.tone), tone => Chip(h, {label: tone, tone})))
		),
		Cell(h, COLUMNS.cpu).children(
			Spark(h, {label: `${item.name} CPU`, max: 100, points: WAVE, tone: item.tone === 'error' ? 'error' : undefined})
		)
	)
}

function table<M>(
	h: Html.H<M>,
	key: string,
	rows: readonly RowOptions[],
	options: {readonly empty?: View.Input<M>} = {}
) {
	return Table(h, {
		columns: [COLUMNS.name, COLUMNS.status, COLUMNS.cpu],
		groups: [
			TableGroup(h, {
				count: rows.length,
				key: 'apps',
				rows: Array.isReadonlyArrayEmpty(rows) ? options.empty : Array.map(rows, item => tableRow(h, item)),
				title: 'Apps'
			})
		],
		key,
		label: 'Apps'
	})
}

// The sections an app such as Deploy declares, for the gallery's shells.
export const GALLERY_SECTIONS = sections([
	{id: 'machine', key: 'm', label: 'Machine', symbol: 'server.rack'},
	{id: 'apps', key: 'a', label: 'Apps', symbol: 'square.grid.2x2'},
	{id: 'jobs', key: 'j', label: 'Jobs', symbol: 'clock'},
	{id: 'exposures', key: 'e', label: 'Exposures', symbol: 'globe'}
])

// The gallery's account, signed in with a GitHub name and no picture.
export function galleryAccount(still: Press) {
	return {
		account: Option.some(
			SignedIn.make({profile: Option.some(Profile.make({avatar: Option.none(), name: 'MP281X'})), signOut: true})
		),
		pending: false,
		press: still,
		signIn: still
	} satisfies AccountOptions
}

function nav(label: string, options: {readonly count?: number; readonly current?: boolean} = {}) {
	return {
		count: Option.fromUndefinedOr(options.count),
		current: options.current === true,
		href: `#${label}`,
		label,
		mark: Option.none(),
		press: Option.none(),
		symbol: Option.some('square.grid.2x2')
	} satisfies NavPage
}

function shell<M>(
	h: Html.H<M>,
	still: Press,
	options: {readonly list: PaneOptions<M>; readonly notice?: string; readonly pages: readonly NavPage[]}
) {
	return Shell(h, {
		account: galleryAccount(still),
		app: 'deploy',
		back: Option.none(),
		detail: {content: () => Placeholder(h, 'Choose an app'), read: READY, title: ''},
		detailKey: Option.none(),
		extra: {label: 'Pages', pages: options.pages},
		list: options.list,
		name: 'Deploy',
		notice: options.notice,
		retry: still,
		sections: navSections(GALLERY_SECTIONS, {current: 'apps', href: id => `#${id}`, press: () => still})
	})
}

function barsOf(options: {readonly held?: boolean; readonly slots?: number; readonly zero?: boolean}) {
	const slots = options.slots ?? 24
	const zero = options.zero === true
	return {
		down: Array.makeBy(slots, index => ({
			color: 'var(--error)',
			value: index % 5,
			x: index,
			y: zero ? 0 : (index % 5) / 20
		})),
		height: '96px',
		held: options.held === true,
		label: 'Requests per hour',
		moment: {index: 6, text: '06:00, 46 requests'},
		slots,
		ticks: [
			{label: '−24h', x: 0},
			{label: 'now', x: Number.decrement(slots)}
		],
		up: Array.makeBy(slots, index => ({
			color: 'var(--muted)',
			value: 40 + index,
			x: index,
			y: zero ? 0 : 0.3 + 0.6 * Math.abs(Math.sin(index / 4))
		}))
	} satisfies BarsOptions
}

function bars<M>(h: Html.H<M>, options: Parameters<typeof barsOf>[0]) {
	return Bars(h, barsOf(options))
}

type SpanOptions = {readonly force?: Forced; readonly name: string; readonly state?: string}

function waterfall<M>(h: Html.H<M>, rows: readonly SpanOptions[]) {
	return Waterfall.Root(h).children(
		Waterfall.Scale(h, {start: '0', ticks: ['50', '100', '182'], unit: 'ms'}),
		...Array.map(rows, (item, index) =>
			Waterfall.Row(
				h,
				{
					depth: index === 0 ? 0 : 1,
					left: index * 0.1,
					name: item.name,
					root: index === 0,
					state: item.state,
					value: '40 ms',
					width: 0.3
				},
				button => button.key(`${index}`).attr('data-force', item.force)
			)
		)
	)
}

function dialog<M>(
	h: Html.H<M>,
	options: {readonly alert?: string; readonly body: string; readonly pending?: boolean}
) {
	return h.dialog
		.class('ui-dialog')
		.attrs({'aria-label': 'Delete item', open: ''})
		.style({position: 'static'})
		.children(
			h.h2.children('Delete item'),
			Prose(h).children(h.p.children(options.body)),
			String.isNonEmpty(options.alert ?? '') && h.p.attr('role', 'alert').children(options.alert),
			h.div
				.class('ui-dialog-actions')
				.children(
					Button(h, {disabled: options.pending}).children('Cancel'),
					Button(h, {disabled: options.pending, variant: 'danger'}).children(
						options.pending === true ? 'Deleting…' : 'Delete'
					)
				)
		)
}

type LeafOptions = {readonly side: LeafSide; readonly state: LeafState}

// The pages turned in the reader: the strip of its slots, the first one showing.
function pages<M>(h: Html.H<M>, slots: readonly (readonly LeafOptions[])[], options: {readonly force?: Forced} = {}) {
	return ReaderPage(h, 'Chapter 12')
		.attr('data-force', options.force)
		.children(
			Strip(h).children(
				// One slot of the strip: its pages alone or as a spread, each its scan or what stands in its place.
				Array.map(slots, (leaves, index) => {
					const key = `${Number.increment(index)}`
					return Turn(h, {current: index === 0, key}).children(
						Paper(h, Option.none()).children(
							Array.map(leaves, (leaf, at) => {
								const page = `Page ${key}${leaves.length > 1 ? `-${Number.increment(at)}` : ''}`
								return Leaf(h, leaf.side)
									.key(`${at}`)
									.children(
										leaf.state === 'loading' && Spinner(h, 'Loading page'),
										leaf.state === 'failed' &&
											PageStatus(h, {symbol: 'arrow.clockwise', text: `Retrying ${page}`, tone: 'progress'}),
										leaf.state === 'drawn' && Scan(h, {alt: page, src: sketch(600, 900, page)})
									)
							})
						)
					)
				})
			)
		)
}

function reader<M>(
	h: Html.H<M>,
	still: Press,
	options: {readonly alert?: string; readonly page?: View.Input<M>; readonly title?: string} = {}
) {
	return Reader(h, {
		back: {href: '#', label: 'Series', press: still},
		line: Option.some(
			Option.match(Option.fromUndefinedOr(options.alert), {
				onNone: () => ({alert: false, text: '3 of 20'}),
				onSome: text => ({alert: true, text})
			})
		),
		page: options.page ?? pages(h, [[{side: 'single', state: 'drawn'}]]),
		scrubber: Scrubber(h, {count: 20, page: 3}),
		title: options.title ?? 'Chapter 12'
	})
}

// A toast where the page would float it, so it sits in its case.
function toast<M>(h: Html.H<M>, options: Parameters<typeof Toast<M>>[1]) {
	return Toast(h, options).style({position: 'static', transform: 'none'})
}

// A table of `rows` under a name and a status column; `head` puts controls, such as sort buttons, in place of the labels.
function rowsTable<M>(
	h: Html.H<M>,
	key: string,
	rows: View.Input<M>,
	options: {readonly head?: readonly View.Input<M>[]} = {}
) {
	return Table(h, {columns: NAMED, key, label: 'Apps', rows, ...options})
}

// A row whose name cell holds `name`, its link or button, then `after`, such as its disclosure.
function namedRow<M>(
	h: Html.H<M>,
	key: string,
	name: View.Input<M>,
	options: {readonly after?: View.Input<M>; readonly status?: View.Input<M>; readonly wrap?: boolean} = {}
) {
	return TableRow(h, {key, wrap: options.wrap}).children(
		Cell(h, COLUMNS.name, {name: true}).children(Mark(h, {symbol: 'terminal'}), name),
		Cell(h, COLUMNS.status).children(options.status),
		options.after
	)
}

// A table led by its verdict, opened on its two rows when `expanded`.
function verdictTable<M>(h: Html.H<M>, key: string, verdict: Verdict, options: {readonly expanded: boolean}) {
	return Table(h, {
		columns: NAMED,
		groups: [
			VerdictRow(h, {
				expanded: options.expanded,
				rows: [
					namedRow(h, 'api', Text(h, {text: 'api'}), {status: Meta(h, 'Restarting · 3 times in the last hour')}),
					namedRow(h, 'worker', Text(h, {text: 'worker'}), {status: Meta(h, 'Failed · exit 1')})
				],
				toggle: Function.identity,
				verdict
			})
		],
		key,
		label: 'Apps'
	})
}

// Rows of each kind of target, each forced to `force`: one opening in place, one in a new tab, one doing one thing.
function rowKinds<M>(h: Html.H<M>, key: string, options: {readonly force?: Forced} = {}) {
	return rowsTable(h, key, [
		namedRow(
			h,
			'target',
			RowTarget(h, {href: '#scope', open: Function.identity})
				.attr('data-force', options.force)
				.children(Text(h, {text: 'Opens in place'})),
			{status: Meta(h, 'RowTarget')}
		),
		namedRow(
			h,
			'external',
			RowExternal(h, {href: 'https://example.com', label: 'Opens a new tab'})
				.attr('data-force', options.force)
				.children(Text(h, {text: 'Opens a new tab'})),
			{status: Meta(h, 'RowExternal')}
		),
		namedRow(
			h,
			'button',
			RowButton(h, {label: 'Does one thing'})
				.attr('data-force', options.force)
				.children(Text(h, {text: 'Does one thing'})),
			{status: Meta(h, 'RowButton')}
		)
	])
}

// Headers that sort the rows: by name, rising, and the status unsorted; `force` is the status header's state.
function sorted<M>(h: Html.H<M>, key: string, options: {readonly descending?: boolean; readonly force?: Forced} = {}) {
	return rowsTable(
		h,
		key,
		[namedRow(h, 'scope', Text(h, {text: 'Scope'})), namedRow(h, 'caddy', Text(h, {text: 'caddy'}))],
		{
			head: [
				SortButton(h, {
					column: 'Name',
					label: options.descending === true ? 'Sort by name, rising' : 'Sort by name, falling',
					sorted: Option.some({ascending: options.descending !== true})
				}),
				SortButton(h, {column: 'Status', label: 'Sort by status', sorted: Option.none()}).attr(
					'data-force',
					options.force
				)
			]
		}
	)
}

// A name split into what a search found, in any case, and the rest.
function runs(text: string, query: string) {
	return pipe(
		text,
		String.split(new RegExp(`(${query})`, 'iu')),
		Array.filter(String.isNonEmpty),
		Array.map(part => ({match: String.toLowerCase(part) === String.toLowerCase(query), text: part})),
		found => found satisfies Runs
	)
}

// A row as a search found it: the query marked in its name and in its quiet words.
function foundRow<M>(h: Html.H<M>, name: string, meta: string, query: string) {
	return namedRow(h, name, [
		RowTarget(h, {href: `#${name}`, open: Function.identity}).children(
			h.span
				.class('ui-text')
				.attr('title', name)
				.children(Matched(h, runs(name, query)))
		),
		Meta(h, meta, Option.some(runs(meta, query)))
	])
}

// A palette as the page would open it, with `query` typed: once drawn, `drawPalettes` puts the palette's own markup in its place over these entries, each with the mark its row or action draws.
function palette<M>(h: Html.H<M>, query: string, entries: readonly PaletteEntryOptions[]) {
	return h.div.attr('data-gallery-palette', query).children(
		Array.map(entries, (entry, index) =>
			h.span
				.key(`${index}`)
				.attrs({'data-group': entry.group, 'data-kind': entry.kind, 'data-label': entry.label})
				.children(Predicate.isUndefined(entry.symbol) ? undefined : Icon(h, entry.symbol, 14))
		)
	)
}

// The palettes the gallery holds a place for, each drawn by the palette's own code over the entries its place names, open where it stands.
export function drawPalettes(root: ParentNode) {
	for (const place of root.querySelectorAll<HTMLElement>('[data-gallery-palette]')) {
		place.replaceWith(
			stillPalette(
				place.dataset['galleryPalette'] ?? '',
				Array.map(Array.fromIterable(place.children), entry => ({
					control: Option.none(),
					group: Option.getOrElse(
						Schema.decodeUnknownOption(Group)(entry.getAttribute('data-group')),
						Function.constant('Matches' as const)
					),
					keys: [],
					kind: entry.getAttribute('data-kind') ?? '',
					label: entry.getAttribute('data-label') ?? '',
					mark: Option.map(Option.fromNullishOr(entry.firstElementChild), mark => mark.cloneNode(true))
				}))
			)
		)
	}
}

// Every shared primitive in each state it has, forced so nothing needs a pointer, and under hostile data: empty, one, many, long and a failed read.
export function States<M>(h: Html.H<M>, still: Press, choose: ToolbarOptions['choose']) {
	return h.div.class('ui-gallery-board').children(
		h.h2.class('ui-gallery-title').children('States and data'),
		primitive(h, {
			data: [{label: 'long', view: Button(h).children('Remove every saved session from this machine')}],
			label: 'Button',
			none: 'No loading or failed state of its own: a write changes the list as it is pressed, and a refusal brings the row back with why in a notice.',
			states: [
				{label: 'rest', view: buttons(h)},
				...Array.map(PRESSES, press => ({label: press.label, view: buttons(h, {force: press.force})})),
				{label: 'disabled', view: buttons(h, {disabled: true})}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'long',
					view: LinkButton(h, {href: '#'}).children(
						Icon(h, 'arrow.down.circle'),
						'Download the whole archive of 1,204 notes'
					)
				}
			],
			label: 'LinkButton',
			none: 'No disabled, loading or failed state: a link has none.',
			states: [
				{label: 'rest', view: LinkButton(h, {href: '#'}).children(Icon(h, 'arrow.down.circle'), 'Download')},
				...Array.map(PRESSES, press => ({
					label: press.label,
					view: LinkButton(h, {href: '#'})
						.attr('data-force', press.force)
						.children(Icon(h, 'arrow.down.circle'), 'Download')
				}))
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'long',
					view: ToolButton(h, {arguments: '{}', label: 'Mark every chapter of this series read', tool: 'mark_chapter'})
				}
			],
			label: 'ToolButton',
			none: 'No loading or failed state: the MCP host runs the tool and the view reads again.',
			states: [
				{label: 'rest', view: ToolButton(h, {arguments: '{}', label: 'Mark read', tool: 'mark_chapter'})},
				...Array.map(PRESSES, press => ({
					label: press.label,
					view: ToolButton(h, {arguments: '{}', label: 'Mark read', tool: 'mark_chapter'}).attr(
						'data-force',
						press.force
					)
				}))
			]
		}),
		primitive(h, {
			data: [],
			label: 'IconButton',
			none: 'No loading or failed state. Its label is its tooltip, so no long text shows.',
			states: [
				{label: 'rest', view: iconButtons(h)},
				...Array.map(PRESSES, press => ({label: press.label, view: iconButtons(h, {force: press.force})})),
				{label: 'toggled on', view: IconButton(h, {label: 'Starred', pressed: true, symbol: 'eye'})},
				{label: 'disabled', view: iconButtons(h, {disabled: true})}
			]
		}),
		primitive(h, {
			data: [
				{label: 'one', view: Segmented(h, 'Filter').children(SegmentButton(h, {current: true, label: 'All'}))},
				{
					label: 'many',
					view: Segmented(h, 'Range').children(
						...Array.map(['1h', '6h', '24h', '7d', '30d', '90d', '1y', 'All'], (label, index) =>
							SegmentButton(h, {current: index === 2, label}).key(label)
						)
					)
				},
				{
					label: 'long',
					view: Segmented(h, 'Filter').children(
						SegmentButton(h, {count: 1204, current: true, label: 'Waiting for review'}),
						SegmentButton(h, {count: 0, current: false, label: 'Failed after retrying'})
					)
				}
			],
			label: 'Segmented · SegmentLink',
			none: 'No disabled, loading or failed state: a filter with nothing in it shows its count of 0. SegmentLink is a segment that is a link, such as a series, styled as the button.',
			states: [
				{label: 'rest', view: segments(h)},
				...Array.map(PRESSES, press => ({label: press.label, view: segments(h, {force: press.force})})),
				{label: 'links: rest', view: segmentLinks(h)},
				...Array.map(PRESSES, press => ({label: `links: ${press.label}`, view: segmentLinks(h, {force: press.force})}))
			]
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: search(h, {})},
				{label: 'long', view: search(h, {value: LONG})}
			],
			label: 'Search · SearchInput',
			none: 'No pressed, loading or failed state: a search that finds nothing shows the list’s empty state.',
			states: [
				{label: 'rest', view: search(h, {value: 'scope'})},
				{label: 'hovered', view: search(h, {force: 'hover', value: 'scope'})},
				{label: 'focused', view: search(h, {force: 'focus', value: 'scope'})},
				{label: 'disabled', view: search(h, {disabled: true, value: 'scope'})}
			]
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: field(h, 'empty', {value: ''})},
				{label: 'long', view: field(h, 'long', {error: SENTENCE, value: LONG})}
			],
			label: 'Form · Field · Input',
			none: 'No pressed or loading state: a form waits on its submit button. Form checks its fields through the screen, not the browser, and a button outside it submits it.',
			states: [
				{label: 'rest', view: field(h, 'rest', {value: '8080'})},
				{label: 'hovered', view: field(h, 'hover', {force: 'hover', value: '8080'})},
				{label: 'focused', view: field(h, 'focus', {force: 'focus', value: '8080'})},
				{label: 'disabled', view: field(h, 'disabled', {disabled: true, value: '8080'})},
				{label: 'failed', view: field(h, 'failed', {error: 'Choose a port above 1024', value: '80'})},
				{
					label: 'form: submitted from outside, a field refused',
					view: Stack(h).children(
						Form(h, 'gallery-form').children(
							Field(h, {
								control: Input(h, {id: 'gallery-form-name'}).attr('value', 'deploy-caddy'),
								id: 'gallery-form-name',
								label: 'Name'
							}),
							field(h, 'form-port', {error: 'Choose a port above 1024', value: '80'})
						),
						Button(h, {form: 'gallery-form', variant: 'primary'}).children('Save')
					)
				}
			]
		}),
		primitive(h, {
			data: [{label: 'long', view: row(h, Kbd(h, '⌘ ⇧ K'), Kbd(h, 'Escape'))}],
			label: 'Kbd',
			none: 'Not interactive: it only names a key.',
			states: [{label: 'rest', view: Kbd(h, '/')}]
		}),
		primitive(h, {
			data: [
				{label: 'one', view: menu(h, choose, [command('one', 'Restart')])},
				{
					label: 'many',
					view: menu(h, choose, [
						...Array.makeBy(MANY - 2, index => command(`item-${index}`, `Restart worker ${Number.increment(index)}`)),
						command('stop', 'Stop', {destructive: true}),
						command('delete', 'Delete', {destructive: true})
					])
				},
				{
					label: 'long',
					view: menu(
						h,
						choose,
						[command('long', `Copy ${LONG}`), command('remove', 'Remove from every machine', {destructive: true})],
						{prompt: SENTENCE}
					)
				}
			],
			label: 'Menu',
			none: 'No loading or failed state: a menu closes once chosen, and the screen shows the write.',
			states: [
				{label: 'rest', view: menu(h, choose, [command('a', 'Restart'), command('b', 'Delete', {destructive: true})])},
				...Array.map(PRESSES, press => ({
					label: press.label,
					view: inside(h, {state: press.force, target: '.ui-menu-item'}).children(
						menu(h, choose, [command('a', 'Restart'), command('b', 'Delete', {destructive: true})])
					)
				})),
				{
					label: 'checked',
					view: menu(h, choose, [
						Control.cases.Choice.make({checked: true, id: 'name', label: 'By name'}),
						Control.cases.Choice.make({checked: false, id: 'cpu', label: 'By CPU'})
					])
				},
				{
					label: 'disabled',
					view: menu(h, choose, [
						command('a', 'Restart', {disabled: true}),
						command('b', 'Delete', {destructive: true, disabled: true})
					])
				}
			]
		}),
		primitive(h, {
			data: [
				{label: 'one', view: Toolbar(h, {actions: Array.takeRight(ACTIONS, 1), choose})},
				{
					label: 'many',
					view: Toolbar(h, {
						actions: [
							...Array.makeBy(6, index =>
								Control.cases.Command.make({
									id: `action-${index}`,
									label: `Action ${Number.increment(index)}`,
									symbol: Option.some('terminal')
								})
							),
							Control.cases.Command.make({
								id: 'add',
								label: 'Add a machine to the tailnet',
								primary: true,
								symbol: Option.some('plus')
							})
						],
						choose
					})
				}
			],
			label: 'Toolbar',
			none: 'Its controls carry the hover, focus and press states above. A narrow column folds all but the first into More.',
			states: [
				{label: 'rest', view: Toolbar(h, {actions: ACTIONS, choose})},
				{
					label: 'disabled',
					view: Toolbar(h, {actions: Array.map(ACTIONS, action => ({...action, disabled: true})), choose})
				}
			]
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: Chip(h, {label: ''})},
				{label: 'long', view: Chip(h, {label: SENTENCE, tone: 'warning'})}
			],
			label: 'Chip',
			none: 'Not interactive. A failure is its error tone.',
			states: [
				{
					label: 'tones',
					view: row(
						h,
						Chip(h, {label: 'Plain'}),
						...Array.map(Tone.literals, tone => Chip(h, {label: tone, tone}).key(tone))
					)
				}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'failed read',
					view: row(
						h,
						Mark(h, {picture: MISSING_PICTURE}),
						Avatar(h, {initial: 'M', url: Option.some(MISSING_PICTURE)})
					)
				},
				{label: 'transparent picture', view: row(h, Avatar(h, {initial: 'M', url: Option.some(TRANSPARENT_PICTURE)}))}
			],
			label: 'Mark · Avatar',
			none: 'Not interactive. A failed mark tells its caller, which falls back to the item’s symbol; a person’s failed picture shows their initial.',
			states: [
				{
					label: 'rest',
					view: row(
						h,
						Mark(h, {symbol: 'terminal'}),
						Mark(h, {brand: 'dual'}),
						Avatar(h, {initial: 'M', url: Option.none()})
					)
				}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'sized: a cover at 48 × 72',
					view: Picture(h, sketch(480, 720, 'cover'), {alt: 'Cover', size: {height: 72, width: 48}})
				},
				{label: 'size-less, tall: capped at 320 px', view: Picture(h, sketch(600, 1400), {alt: 'A tall picture'})},
				{label: 'size-less, wide: the column’s width', view: Picture(h, sketch(1600, 500), {alt: 'A wide picture'})},
				{label: 'size-less, small: its own size', view: Picture(h, sketch(120, 80), {alt: 'A small picture'})},
				{
					label: 'failed read',
					view: row(
						h,
						Picture(h, MISSING_PICTURE, {size: {height: 72, width: 48}}),
						Picture(h, `${MISSING_PICTURE}?size-less`)
					)
				}
			],
			label: 'Picture',
			none: 'Not interactive and no loading state: a sized picture holds its box on the fill until it lands, and a size-less one takes no room until then.',
			states: []
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: quantity(h, 0, capacityFigure(0), {label: 'Disk'})},
				{label: 'over', view: quantity(h, 1.4, capacityFigure(1433), {label: 'Disk', tone: 'error'})},
				{label: 'ring', view: row(h, meter(h, 0.25, {ring: true}), meter(h, 0.9, {ring: true, tone: 'error'}))},
				{label: 'span', view: meter(h, 0.4, {label: '3 h 21 min to go', span: true})}
			],
			label: 'Meter · Quantity',
			none: 'Not interactive.',
			states: [{label: 'rest', view: quantity(h, 0.42, capacityFigure(420), {label: 'Disk'})}]
		}),
		primitive(h, {
			data: [
				{
					label: 'empty',
					view: table(h, 'empty', [], {empty: Empty(h, {symbol: 'doc.text', title: 'No apps yet'})}),
					wide: true
				},
				{label: 'one', view: table(h, 'one', [{name: 'Scope'}]), wide: true},
				{
					label: 'many',
					view: table(
						h,
						'many',
						Array.makeBy(MANY, index => ({meta: `${index} restarts`, name: `worker-${Number.increment(index)}`}))
					),
					wide: true
				},
				{label: 'long', view: table(h, 'long', [{meta: SENTENCE, name: LONG, tone: 'warning'}]), wide: true},
				{
					label: 'failed read',
					view: shell(h, still, {
						list: {
							content: Function.constUndefined,
							read: PaneRead.Failed({cause: 'Deploy is unreachable', noun: 'apps'}),
							title: 'Apps'
						},
						pages: []
					}),
					wide: true
				}
			],
			label: 'Table · rows',
			none: 'Rows have no disabled state and no press style of their own: pressed equals hovered.',
			states: [
				{
					label: 'rest · hovered · focused · pressed · current · loading · failed',
					view: table(h, 'states', [
						{name: 'rest'},
						{force: 'hover', name: 'hovered'},
						{force: 'focus', name: 'focused'},
						{force: 'hover active', name: 'pressed'},
						{current: true, name: 'current'},
						{busy: true, meta: 'restarting', name: 'loading'},
						{meta: 'exited 1', name: 'failed', tone: 'error'}
					]),
					wide: true
				}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'long',
					view: rowsTable(h, 'kinds-long', [
						namedRow(h, 'long', [
							RowExternal(h, {href: `https://${LONG}`}).children(Text(h, {text: LONG})),
							Meta(h, SENTENCE)
						])
					]),
					wide: true
				}
			],
			label: 'RowTarget · RowExternal · RowButton',
			none: 'Each covers its row: pressed equals hovered, and none has a disabled or loading state; the row’s busy state is the Table’s. RowLink is the plain link under RowTarget, SegmentLink and Back, with nothing of its own to draw.',
			states: [
				{label: 'rest', view: rowKinds(h, 'kinds'), wide: true},
				...Array.map(PRESSES, press => ({
					label: press.label,
					view: rowKinds(h, `kinds-${press.force}`, {force: press.force}),
					wide: true
				}))
			]
		}),
		primitive(h, {
			data: [],
			label: 'SortButton',
			none: 'No hover, press, disabled or loading style: the sorted column reads in the text colour, the others quiet.',
			states: [
				{label: 'sorted rising', view: sorted(h, 'sort-up'), wide: true},
				{
					label: 'sorted falling · status focused',
					view: sorted(h, 'sort-down', {descending: true, force: 'focus'}),
					wide: true
				}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'many',
					view: rowsTable(h, 'more-many', [
						namedRow(h, 'scope', Text(h, {text: 'Scope'}), {
							after: RowDisclosure(h, {key: 'processes', summary: `${MANY} processes`})
								.attr('open', '')
								.children(
									Tree(h, 'Processes').children(
										...Array.makeBy(MANY, index =>
											TreeRow(h, {
												depth: index === 0 ? 0 : 1,
												key: `${index}`,
												name: `worker ${index}`,
												trailing: `${index * 4} MB`
											})
										)
									)
								)
						})
					]),
					wide: true
				},
				{
					label: 'long',
					view: rowsTable(h, 'more-long', [
						namedRow(h, 'quote', Text(h, {text: LONG}), {
							after: RowDisclosure(h, {key: 'processes', summary: SENTENCE}),
							wrap: true
						}),
						RowMore(h, 'quote:more').children(Prose(h).children(ProseText(h, 'quote').children(`${SENTENCE} ${LONG}`)))
					]),
					wide: true
				}
			],
			label: 'RowDisclosure · RowMore',
			none: 'The summary opens and closes with the browser’s own disclosure; neither has a disabled, loading or failed state.',
			states: [
				{
					label: 'closed · open · more under a row',
					view: rowsTable(h, 'more', [
						namedRow(h, 'closed', Text(h, {text: 'Scope'}), {
							after: RowDisclosure(h, {key: 'processes', summary: '2 processes'}).children(
								Tree(h, 'Processes').children(TreeRow(h, {depth: 0, key: 'node', name: 'Node.js', trailing: '146 MB'}))
							)
						}),
						namedRow(h, 'open', Text(h, {text: 'Gateway'}), {
							after: RowDisclosure(h, {key: 'processes', summary: '2 processes'})
								.attr('open', '')
								.children(
									Tree(h, 'Processes').children(
										TreeRow(h, {depth: 0, key: 'node', name: 'Node.js', trailing: '146 MB'}),
										TreeRow(h, {depth: 1, key: 'worker', meta: '--worker', name: 'Node.js', trailing: '48 MB'})
									)
								)
						}),
						namedRow(h, 'cited', Text(h, {text: 'Saved post'}), {status: Meta(h, 'expanded')}),
						RowMore(h, 'cited:more').children(
							Prose(h).children(ProseText(h, 'quote').children('Keep the reader’s place across a fold.'))
						)
					]),
					wide: true
				}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'many names: three, then a count',
					view: verdictTable(h, 'verdict-many', verdictOf(['api', 'worker', 'db', 'cache', 'queue']), {
						expanded: false
					}),
					wide: true
				}
			],
			label: 'VerdictRow',
			none: 'It never leaves its place: the words change, so the chart and rows under it never move. Everything ok opens nothing; a press on what needs a look opens it under the row and a second closes it.',
			states: [
				{label: 'everything ok', view: verdictTable(h, 'verdict-ok', verdictOf([]), {expanded: false}), wide: true},
				{
					label: 'needs a look · closed',
					view: verdictTable(h, 'verdict-closed', verdictOf(['api', 'worker']), {expanded: false}),
					wide: true
				},
				{
					label: 'needs a look · open',
					view: verdictTable(h, 'verdict-open', verdictOf(['api', 'worker']), {expanded: true}),
					wide: true
				}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'names that differ at their end',
					view: rowsTable(h, 'ends-many', [
						namedRow(h, 'a', Text(h, {ends: true, text: 'deslop-stash-preview-worktree-20001'})),
						namedRow(h, 'b', Text(h, {ends: true, text: 'deslop-stash-preview-worktree-20002'})),
						namedRow(h, 'c', Text(h, {ends: true, text: LONG}))
					])
				}
			],
			label: 'Ends · Cell depth',
			none: 'Not interactive: a name cut in its middle keeps its last part; a child row’s name sits one step in.',
			states: [
				{
					label: 'a chart under its name',
					view: rowsTable(h, 'ends-under', [
						TableRow(h, {key: 'opm'}).children(
							Cell(h, COLUMNS.name, {name: true}).children(
								Mark(h, {symbol: 'terminal'}),
								Text(h, {text: 'OPM'}),
								Text(h, {text: 'Connection timed out', tone: 'error'})
							),
							Cell(h, COLUMNS.status).children(Text(h, {text: '8/59'})),
							RowUnder(h).children(
								Spark(h, {
									bars: true,
									label: 'Runs per minute, 8 failed',
									marked: Array.makeBy(WAVE.length, index => index % 8 === 5),
									max: 100,
									points: WAVE,
									tone: 'error'
								})
							)
						)
					])
				},
				{
					label: 'rest',
					view: rowsTable(h, 'ends', [
						namedRow(h, 'short', Text(h, {ends: true, text: 'stash-20001'})),
						TableRow(h, {key: 'child'}).children(
							Cell(h, COLUMNS.name, {depth: 1, name: true}).children(
								Mark(h, {symbol: 'terminal'}),
								Text(h, {ends: true, text: 'node --worker'})
							),
							Cell(h, COLUMNS.status)
						)
					])
				}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'no match',
					view: rowsTable(h, 'match-none', [foundRow(h, 'Gateway', 'deslop-gateway.service', 'zz')]),
					wide: true
				},
				{
					label: 'many matches',
					view: rowsTable(h, 'match-many', [
						foundRow(h, 'a banana and a papaya', 'a bandana at a gala', 'a'),
						foundRow(h, 'Scope', 'deslop-scope.service', 'a')
					]),
					wide: true
				},
				{label: 'long', view: rowsTable(h, 'match-long', [foundRow(h, LONG, SENTENCE, 'tailnet')]), wide: true}
			],
			label: 'Matched · Meta',
			none: 'Not interactive: the runs a search found, marked inside the words of a name or its quiet line.',
			states: [
				{
					label: 'rest: “scope” found',
					view: rowsTable(h, 'match', [
						foundRow(h, 'Scope', 'deslop-scope.service', 'scope'),
						foundRow(h, 'Gateway', 'sends traces to scope', 'scope')
					]),
					wide: true
				}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'many pages · long title',
					view: shell(h, still, {
						list: {
							content: () => table(h, 'shell', [{name: 'Scope'}]),
							read: READY,
							subtitle: '1,204 apps on 3 machines',
							title: 'Applications running on every machine in the tailnet'
						},
						pages: [
							...Array.makeBy(MANY, index => nav(`Page ${Number.increment(index)}`, {count: index * 7})),
							nav(LONG, {count: 1_204_312})
						]
					}),
					wide: true
				}
			],
			label: 'Shell',
			none: 'Sidebar pages have no disabled state. Its empty and failed reads are the Table’s above. Screen is the page’s plain wrapper around a shell or a reader and what opens over it, with nothing of its own to draw.',
			states: [
				{
					label: 'pages: current · hovered · focused · pressed — columns: loading',
					view: inside(h, {state: 'hover', target: "[href='#jobs']"}).children(
						inside(h, {state: 'focus', target: "[href='#Logs']"}).children(
							inside(h, {state: 'hover active', target: "[href='#Traces']"}).children(
								Shell(h, {
									account: galleryAccount(still),
									app: 'deploy',
									back: Option.none(),
									detail: {content: Function.constUndefined, read: PaneRead.Loading(), title: 'Scope'},
									detailKey: Option.none(),
									extra: {label: 'Pages', pages: [nav('Logs'), nav('Traces')]},
									list: {content: Function.constUndefined, read: PaneRead.Loading(), title: 'Apps'},
									name: 'Deploy',
									retry: still,
									sections: navSections(GALLERY_SECTIONS, {current: 'apps', href: id => `#${id}`, press: () => still})
								})
							)
						)
					),
					wide: true
				},
				{
					label: 'failed refresh: the mark in each bar opens why',
					view: shell(h, still, {
						list: {content: () => table(h, 'stale', [{name: 'Scope'}]), read: READY, title: 'Apps'},
						notice: 'Could not refresh: connect ECONNREFUSED 100.64.0.3:5101',
						pages: []
					}),
					wide: true
				},
				{
					label: 'page: one column',
					view: Page(h, {
						content: Empty(h, {symbol: 'person.crop.circle', title: 'Sign in with GitHub'}),
						title: 'Deploy'
					}),
					wide: true
				}
			]
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: Facts(h, 'empty', [])},
				{label: 'one', view: Facts(h, 'one', [{label: 'Port', value: '5101'}])},
				{
					label: 'many',
					view: Facts(
						h,
						'many',
						Array.makeBy(10, index => ({
							label: `Fact ${Number.increment(index)}`,
							symbol: 'clock' as const,
							value: `${index * 13}`
						}))
					)
				},
				{
					label: 'long',
					view: Facts(h, 'long', [
						{label: 'Unit', value: LONG},
						{label: 'Why the deploy was rolled back', value: SENTENCE}
					])
				},
				{
					label: 'failed read',
					view: Facts(h, 'failed', [{label: 'Uptime', value: Text(h, {text: 'Unknown', tone: 'error'})}])
				}
			],
			label: 'Facts',
			none: 'Not interactive.',
			states: []
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: Readout(h, {value: '—'})},
				{
					label: 'many',
					view: Readouts(
						h,
						'many',
						Array.makeBy(6, index => ({label: `Region ${Number.increment(index)}`, value: `${index * 40}`}))
					)
				},
				{label: 'long', view: Readout(h, {context: SENTENCE, unit: 'requests', value: '1,204,312,009'})},
				{label: 'failed', view: Readouts(h, 'failed', [{label: 'Errors', tone: 'error', value: '12'}])},
				{
					label: 'moved',
					view: Readouts(h, 'moved', [
						{label: 'Departs', note: 'Udine', value: '06:16'},
						{label: 'Arrives', note: 'Milano Centrale', tone: 'warning', value: '10:17', was: '10:16'}
					])
				},
				{
					label: 'stacked in a block',
					view: Block(h, {key: 'stacked', stack: true}).children(
						Readouts(h, 'stacked-times', [
							{label: 'Departs', note: 'Udine', value: '06:16'},
							{label: 'Arrives', note: 'Milano Centrale', value: '10:17'}
						]),
						meter(h, 0.4, {label: '3 h 21 min to go', span: true, tone: 'ink'}),
						Readouts(h, 'stacked-places', [
							{label: 'Platform', value: '6'},
							{label: 'Seat', value: '7B'}
						])
					)
				}
			],
			label: 'Readout · Readouts',
			none: 'Not interactive.',
			states: [{label: 'rest', view: Readout(h, {context: 'peak at 01:45', unit: '%', value: '62'})}]
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: Code(h).children('')},
				{
					label: 'many',
					view: Code(h).children(
						pipe(
							8,
							Array.makeBy(index => `line ${Number.increment(index)}`),
							Array.join('\n')
						)
					)
				},
				{label: 'long', view: Code(h).children(`curl https://${LONG}/api/apps?filter=${String.repeat('x', 80)}`)},
				{label: 'long prose', view: Prose(h).children(h.p.children(`${SENTENCE} ${LONG}`))}
			],
			label: 'Code · Prose · Placeholder',
			none: 'Not interactive.',
			states: [{label: 'rest', view: Placeholder(h, 'Choose an app')}]
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: Prose(h)},
				{
					label: 'many',
					view: Prose(h).children(
						ProseList(h, 'ordered').children(
							...Array.makeBy(MANY, index =>
								ProseItem(h)
									.key(`${index}`)
									.children(`Step ${Number.increment(index)}`)
							)
						)
					)
				},
				{
					label: 'long',
					view: Prose(h).children(
						ProseText(h, 'heading').children(SENTENCE),
						ProseText(h, 'paragraph').children(
							`${SENTENCE} `,
							ExternalLink(h, {href: `https://${LONG}`}).children(`https://${LONG}/a/very/long/path`),
							' ',
							ProseStyled(h, 'code').children(LONG)
						),
						ProseCode(h, `curl https://${LONG}/api/apps?filter=${String.repeat('x', 80)}`)
					)
				}
			],
			label: 'Prose parts · ExternalLink',
			none: 'Only links are interactive: they read as the text they sit in, underlined, and open a new tab, with no hover or press style of their own, so only focus shows. No disabled, loading or failed state.',
			states: [
				{
					label: 'article: title, headings, paragraph, styles, quote, lists, code, rule',
					view: Prose(h).children(
						ProseText(h, 'title').children('Keeping a place across a fold'),
						ProseText(h, 'paragraph').children(
							'A ',
							ProseStyled(h, 'bold').children('fold'),
							' keeps selection, scroll and ',
							ProseStyled(h, 'italic').children('pending work'),
							', and ',
							ProseStyled(h, 'code').children('KeepPlace'),
							' restores it. Read ',
							ExternalLink(h, {href: 'https://example.com'}).children('the post'),
							'.'
						),
						ProseText(h, 'heading').children('What stays'),
						ProseList(h, 'list').children(ProseItem(h).children('Selection'), ProseItem(h).children('Scroll offset')),
						ProseText(h, 'subheading').children('In order'),
						ProseList(h, 'ordered').children(ProseItem(h).children('Fold'), ProseItem(h).children('Unfold')),
						ProseText(h, 'quote').children('Design for one hand folded.'),
						ProseCode(h, 'node --env-file=.env dist/server.js'),
						ProseRule(h),
						ProseText(h, 'paragraph').children('After the break.')
					),
					wide: true
				},
				...Array.map(PRESSES, press => ({
					label: `link ${press.label}`,
					view: Prose(h).children(
						ProseText(h, 'paragraph').children(
							'Read ',
							ExternalLink(h, {href: 'https://example.com'}).attr('data-force', press.force).children('the post'),
							'.'
						)
					)
				})),
				{
					label: 'link in facts',
					view: Facts(h, 'links', [
						{label: 'Source', value: ExternalLink(h, {href: 'https://example.com'}).children('example.com')}
					])
				}
			]
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: Section(h, {body: undefined, key: 'empty', label: 'Ports'})},
				{label: 'one', view: Wrap(h).children(Chip(h, {label: ':5101'}))},
				{
					label: 'many',
					view: Wrap(h).children(
						...Array.makeBy(MANY * 2, index => Chip(h, {label: `:${5100 + index}`}).key(`${index}`))
					)
				},
				{label: 'long', view: Wrap(h).children(Chip(h, {label: LONG}), Chip(h, {label: SENTENCE, tone: 'warning'}))}
			],
			label: 'Section · Wrap',
			none: 'Not interactive: a section is a block with its label line, and a wrap is a line of chips or links that wraps.',
			states: [
				{
					label: 'rest: label, count and trailing over a wrap',
					view: Section(h, {
						body: Wrap(h).children(
							Chip(h, {label: ':5101'}),
							Chip(h, {label: ':5102'}),
							Chip(h, {label: ':443', tone: 'healthy'})
						),
						count: 3,
						key: 'ports',
						label: 'Ports',
						trailing: 'TCP'
					}),
					wide: true
				}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'failed read',
					view: Preview(h).children(PreviewImage(h, {alt: 'Ticket that did not load', src: MISSING_PICTURE}))
				}
			],
			label: 'Preview · PreviewImage · PreviewFrame',
			none: 'No hover or focus style: a press zooms the picture to its own size and back. No loading state: the pane’s read covers it.',
			states: [
				{
					label: 'picture, fitted',
					view: Preview(h).children(PreviewImage(h, {alt: 'Ticket', src: sketch(800, 1100, 'ticket')}))
				},
				{
					label: 'zoomed: its own size',
					view: Preview(h, {zoomed: true}).children(PreviewImage(h, {alt: 'Ticket', src: sketch(800, 1100, 'ticket')}))
				},
				{
					label: 'document the browser draws',
					view: Preview(h).children(PreviewFrame(h, {src: sketch(800, 1100, 'PDF'), title: 'Ticket'}))
				}
			]
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: Spark(h, {label: 'CPU', max: 100, points: []})},
				{label: 'one', view: Spark(h, {label: 'CPU', max: 100, points: [Option.some(40)]})},
				{
					label: 'many',
					view: Spark(h, {
						bars: true,
						label: 'CPU',
						max: 100,
						points: Array.makeBy(240, index => Option.some(40 + 30 * Math.sin(index / 3))),
						tall: true
					})
				},
				{
					label: 'failed read',
					view: Spark(h, {label: 'CPU', max: 100, points: Array.makeBy(60, () => Option.none<number>())})
				}
			],
			label: 'Spark',
			none: 'Not interactive.',
			states: [
				{label: 'rest', view: Spark(h, {label: 'CPU', max: 100, points: WAVE})},
				{label: 'loading', view: Spark(h, {label: 'CPU', max: 100, pending: true, points: []})},
				{label: 'failed', view: Spark(h, {label: 'CPU', max: 100, points: WAVE, tone: 'error'})},
				{
					label: 'marked',
					view: Spark(h, {
						bars: true,
						label: 'Runs per minute, 6 failed',
						marked: Array.makeBy(WAVE.length, index => index % 10 === 3),
						max: 100,
						points: WAVE,
						tone: 'error'
					})
				}
			]
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: bars(h, {zero: true})},
				{label: 'many', view: bars(h, {slots: 168})},
				{
					label: 'long',
					view: Key(h, [
						{color: 'var(--muted)', label: SENTENCE},
						{color: 'var(--error)', label: 'Errors'}
					])
				}
			],
			label: 'Bars · Axis · Key',
			none: 'No hover or press style: the slider moves by pointer or arrow keys. No failed state: a failed read shows the pane’s.',
			states: [
				{label: 'rest', view: bars(h, {})},
				{label: 'focused', view: inside(h, {state: 'focus', target: '.ui-bars-scrub'}).children(bars(h, {}))},
				{label: 'loading', view: bars(h, {held: true})},
				{label: 'axis', view: Axis(h, ['01:05', '01:35', '02:05'])}
			]
		}),
		primitive(h, {
			data: [
				{label: 'empty: draws nothing', view: ChartBlock(h, {chart: barsOf({slots: 0}), total: Option.none()})},
				{
					label: 'total, no chart',
					view: ChartBlock(h, {chart: barsOf({slots: 0}), total: Option.some({unit: 'tokens', value: '0'})})
				},
				{
					label: 'long',
					view: ChartBlock(h, {
						caption: SENTENCE,
						chart: barsOf({slots: 168}),
						total: Option.some({unit: 'requests', value: '1,204,312,009'})
					})
				}
			],
			label: 'ChartBlock',
			none: 'Its chart is Bars, with the states above.',
			states: [
				{
					label: 'rest: total, chart and caption',
					view: ChartBlock(h, {
						caption: 'Requests per hour over 24h',
						chart: barsOf({}),
						total: Option.some({unit: 'requests', value: '7,104'})
					})
				}
			]
		}),
		primitive(h, {
			data: [
				{label: 'one', view: waterfall(h, [{name: 'GET /api/apps'}])},
				{
					label: 'many',
					view: waterfall(
						h,
						Array.makeBy(10, index => ({name: `span ${Number.increment(index)}`}))
					)
				},
				{label: 'long', view: waterfall(h, [{name: `GET https://${LONG}/api/apps`}, {name: SENTENCE}])}
			],
			label: 'Waterfall',
			none: 'No disabled or loading state: a trace still loading shows the pane’s.',
			states: [
				{
					label: 'rest · hovered · focused · pressed · failed',
					view: waterfall(h, [
						{name: 'rest'},
						...Array.map(PRESSES, press => ({force: press.force, name: press.label})),
						{name: 'failed', state: 'error'}
					]),
					wide: true
				}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'one',
					view: Tree(h, 'Processes').children(TreeRow(h, {depth: 0, key: 'node', name: 'Node.js', trailing: '146 MB'}))
				},
				{
					label: 'many · deep',
					view: Tree(h, 'Processes').children(
						...Array.makeBy(8, index =>
							TreeRow(h, {depth: index, key: `${index}`, name: `child ${index}`, trailing: `${index} MB`})
						)
					)
				},
				{
					label: 'long',
					view: Tree(h, 'Processes').children(
						TreeRow(h, {depth: 1, key: 'long', meta: SENTENCE, name: LONG, trailing: '1,204 MB'})
					)
				}
			],
			label: 'Tree',
			none: 'Not interactive.',
			states: []
		}),
		primitive(h, {
			data: [
				{label: 'one', view: Timeline(h, 'Trip').children(Stop(h, {key: 'a', place: {name: 'Bern'}, time: '07:58'}))},
				{
					label: 'many',
					view: Timeline(h, 'Trip').children(
						...Array.makeBy(8, index =>
							Stop(h, {
								key: `${index}`,
								lines: [`Stop ${Number.increment(index)}`],
								minor: index % 2 === 1,
								time: `07:${10 + index * 5}`
							})
						)
					)
				},
				{
					label: 'long · failed',
					view: Timeline(h, 'Trip').children(
						Stop(h, {key: 'long', lines: [SENTENCE], place: {name: LONG}, time: '07:02', tone: 'warning'}),
						Stop(h, {key: 'x', lines: ['Cancelled'], place: {name: 'Bern'}, time: '07:58', tone: 'error'})
					)
				}
			],
			label: 'Timeline',
			none: 'Not interactive.',
			states: []
		}),
		primitive(h, {
			data: [{label: 'long', view: Empty(h, {cause: `${SENTENCE} ${LONG}`, symbol: 'doc.text', title: SENTENCE})}],
			label: 'Empty · Spinner',
			none: 'Not interactive; its actions are Buttons.',
			states: [
				{label: 'rest', view: Empty(h, {symbol: 'doc.text', title: 'Nothing saved yet'})},
				{label: 'loading', view: row(h, Empty(h, {busy: true, title: 'Searching logs…'}), Spinner(h, 'Loading'))},
				{
					label: 'failed',
					view: Empty(h, {
						actions: [Button(h).children('Retry')],
						cause: 'connect ECONNREFUSED',
						symbol: 'exclamationmark.triangle',
						title: 'Deploy is unreachable',
						tone: 'error'
					})
				}
			]
		}),
		primitive(h, {
			data: [{label: 'two-line rows with marks', view: bones(h, 'two-line', 3, {mark: true, twoLine: true})}],
			label: 'Bones',
			none: 'Not interactive; the read that lands replaces it.',
			states: [
				{label: 'table', view: bones(h, 'table', 3, {head: true})},
				{label: 'tag rail', view: bones(h, 'rail', 2, {slots: ['rail']})},
				{label: 'strip', view: bones(h, 'strip', 2, {slots: ['strip']})},
				{label: 'hero', view: bones(h, 'hero', 2, {slots: ['hero']})}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'long',
					view: Notice(h, {action: Button(h).children('Retry'), text: `${SENTENCE} ${LONG}`, tone: 'warning'})
				}
			],
			label: 'Notice',
			none: 'Not interactive; its action is a Button.',
			states: [
				{label: 'rest', view: Notice(h, {text: 'Showing a saved copy'})},
				{label: 'stale', view: Notice(h, {text: 'Showing the last reading from 2m ago', tone: 'warning'})},
				{
					label: 'failed',
					view: Notice(h, {action: Button(h).children('Retry'), text: 'The machine did not answer', tone: 'error'})
				}
			]
		}),
		primitive(h, {
			data: [
				{
					label: 'long',
					view: toast(h, {action: Button(h, {variant: 'ghost'}).children('Undo'), text: `${SENTENCE} ${LONG}`})
				}
			],
			label: 'Toast',
			none: 'Not interactive; its action is a Button.',
			states: [
				{label: 'rest', view: toast(h, {action: Button(h, {variant: 'ghost'}).children('Undo'), text: 'Saved'})},
				{
					label: 'undo',
					view: UndoToast(h, {attempt: 1, text: 'Deleted “Milano to Udine”', undo: still}).style({
						position: 'static',
						transform: 'none'
					})
				},
				// A failed write, as `failureToast` draws every app's: its title and cause, OK, and Retry when asking again can help.
				{
					label: 'failed',
					view: toast(h, {
						action: [Button(h).children('OK'), Button(h).children('Retry')],
						text: 'Couldn’t delete FR 206. The server refused the change.',
						tone: 'error'
					})
				}
			]
		}),
		primitive(h, {
			data: [{label: 'long', view: dialog(h, {body: `${SENTENCE} ${LONG}`})}],
			label: 'Dialog',
			none: 'Its answers are Buttons, with their states above.',
			states: [
				{label: 'rest', view: dialog(h, {body: DIALOG_BODY})},
				{label: 'loading', view: dialog(h, {body: DIALOG_BODY, pending: true})},
				{label: 'failed', view: dialog(h, {alert: 'Could not delete: the note is locked', body: DIALOG_BODY})}
			]
		}),
		primitive(h, {
			data: [
				{label: 'long', view: reader(h, still, {title: SENTENCE}), wide: true},
				{
					label: 'spread: two pages meet at the spine',
					view: reader(h, still, {
						page: pages(h, [
							[
								{side: 'left', state: 'drawn'},
								{side: 'right', state: 'drawn'}
							]
						])
					})
				},
				{
					label: 'many pages: the first shows',
					view: reader(h, still, {
						page: pages(
							h,
							Array.makeBy(20, () => [{side: 'single', state: 'drawn'}])
						)
					})
				},
				{
					label: 'page loading',
					view: reader(h, still, {
						page: pages(h, [
							[
								{side: 'left', state: 'loading'},
								{side: 'right', state: 'drawn'}
							]
						])
					})
				},
				{
					label: 'page failed: retrying',
					view: reader(h, still, {page: pages(h, [[{side: 'single', state: 'failed'}]])})
				},
				{
					label: 'failed read: the chapter',
					view: reader(h, still, {
						alert: 'Couldn’t load chapter 12',
						page: ReaderPage(h, 'Chapter 12').children(
							Empty(h, {symbol: 'exclamationmark.triangle', title: 'Couldn’t load chapter 12', tone: 'error'})
						)
					})
				},
				{
					label: 'page status',
					view: row(
						h,
						PageStatus(h, {symbol: 'exclamationmark.triangle', text: 'Retrying page 4', tone: 'warning'}),
						PageStatus(h, {symbol: 'exclamationmark.triangle', text: 'Page 4 did not load', tone: 'error'})
					)
				}
			],
			label: 'Reader · ReaderPage · Strip · Turn · Paper · Leaf · Scan',
			none: 'No disabled state. The strip turns right to left, one slot a page or a spread; a page still loading shows a spinner in its leaf, and one that failed a PageStatus.',
			states: [
				{label: 'rest: the bar hides', view: reader(h, still)},
				{
					label: 'hovered',
					view: inside(h, {state: 'hover', target: '.ui-reader > .ui-head'}).children(reader(h, still))
				},
				{label: 'focused', view: inside(h, {state: 'focus', target: '.ui-back'}).children(reader(h, still))},
				{
					label: 'page focused: the arrow keys turn it',
					view: reader(h, still, {page: pages(h, [[{side: 'single', state: 'drawn'}]], {force: 'focus'})})
				},
				{label: 'failed: an alert stays', view: reader(h, still, {alert: 'Page 4 did not load'})}
			]
		}),
		primitive(h, {
			data: [
				{label: 'empty: no matches', view: palette(h, 'kubernetes', PALETTE_ENTRIES)},
				{
					label: 'one: a long query',
					view: palette(h, 'deslop-scope-production-eu-central-1.internal', PALETTE_ENTRIES)
				},
				{label: 'long: a query no entry holds', view: palette(h, `${SENTENCE} ${LONG}`, PALETTE_ENTRIES)}
			],
			label: 'Palette (⌘K)',
			none: 'The arrows choose and a pointer chooses as it moves, so the chosen entry is its only state; it has no disabled, loading or failed state. Drawn by the palette’s own code, open in place.',
			states: [
				{label: 'open: rows, actions, pages and apps', view: palette(h, '', PALETTE_ENTRIES)},
				{label: 'a query: best match first', view: palette(h, 'ga', PALETTE_ENTRIES)}
			]
		})
	)
}

function forcedRules(rules: CSSRuleList): readonly string[] {
	return Array.flatMap(Array.fromIterable(rules), rule => {
		if (rule instanceof CSSImportRule) {
			return Option.match(Option.fromNullishOr(rule.styleSheet), {
				onNone: Array.empty,
				onSome: sheet => forcedRules(sheet.cssRules)
			})
		}
		if (rule instanceof CSSMediaRule || rule instanceof CSSContainerRule) {
			const inner = forcedRules(rule.cssRules)
			if (Array.isReadonlyArrayEmpty(inner) || rule.conditionText === '(hover: hover)') return inner

			return [
				`@${rule instanceof CSSMediaRule ? 'media' : 'container'} ${rule.conditionText} {${Array.join(inner, '\n')}}`
			]
		}
		if (!(rule instanceof CSSStyleRule)) return []
		const selector = Array.reduce(FORCES, rule.selectorText, (text, force) =>
			String.replaceAll(text, force.pattern, force.forced)
		)
		return selector === rule.selectorText ? [] : [`${selector} {${rule.style.cssText}}`]
	})
}

// The forced copy of every `:hover`, `:focus-visible`, `:focus-within` and `:active` rule in `sheets`, so `data-force` draws a state exactly as the system styles it, and the primitives the apps get stay as they are. A `(hover: hover)` query is dropped: the gallery shows hover on every screen.
export function forcedStates(sheets: StyleSheetList) {
	return pipe(
		Array.fromIterable(sheets),
		Array.flatMap(sheet => (sheet instanceof CSSStyleSheet ? forcedRules(sheet.cssRules) : [])),
		Array.join('\n')
	)
}
