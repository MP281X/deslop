import {Array, Function, Number, Option, Schema, String, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Axis, Bars, Key, Spark, Stop, Timeline, Tree, TreeRow, Waterfall} from './chart.ts'
import {
	Button,
	Field,
	IconButton,
	Input,
	Kbd,
	LinkButton,
	Menu,
	Search,
	SegmentButton,
	Segmented,
	Toolbar
} from './controls.ts'
import {Block, BlockLabel, Code, Facts, Placeholder, Prose, Readout, Readouts} from './detail.ts'
import {Empty, Notice, Spinner, Toast} from './feedback.ts'
import {Icon} from './icon.ts'
import {PageStatus, Reader} from './reader.ts'
import {Page, Shell} from './shell.ts'
import type {NavPage, PaneOptions} from './shell.ts'
import {Avatar, Chip, Mark, meter, quantity} from './status.ts'
import {Cell, Meta, RowTarget, RowToggle, Table, TableGroup, TableRow, Text} from './table.ts'

import {capacityFigure} from '#src/shared/format.ts'
import {Control} from '#src/shared/model.ts'
import type {MenuItem, Press, ToolbarAction, ToolbarOptions} from '#src/shared/model.ts'
import {PaneRead, READY} from '#src/shared/panes.ts'
import {Tone} from '#src/shared/tokens.ts'

// Values that strain a primitive: an identifier with no break in it, and a sentence.
const LONG = 'deslop-auth-production-eu-central-1.internal.tailnet-2f9c.ts.net'
const SENTENCE =
	'The machine did not answer within 30 seconds after three attempts, so the last reading from 2 h ago is shown until it does'
// A picture that fails to load.
const MISSING_PICTURE = '/gallery-missing-picture.png'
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

const WAVE = Array.makeBy(60, index => Option.some(30 + 25 * Math.sin(index / 6) + (index % 7) * 3))
const ACTIONS: readonly ToolbarAction[] = [
	Control.cases.Command.make({id: 'refresh', label: 'Refresh', symbol: Option.some('arrow.clockwise')}),
	Control.cases.Command.make({destructive: true, id: 'delete', label: 'Delete', symbol: Option.some('trash')}),
	Control.cases.Command.make({id: 'add', label: 'Add', primary: true})
]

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

function search<M>(
	h: Html.H<M>,
	options: {readonly disabled?: boolean; readonly force?: Forced; readonly value?: string}
) {
	return Search(
		h,
		h.input.attrs({
			'aria-label': 'Search',
			'data-force': options.force,
			disabled: options.disabled === true ? '' : undefined,
			placeholder: 'Search',
			type: 'search',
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
	readonly toggle?: boolean
	readonly tone?: Tone
}

function tableRow<M>(h: Html.H<M>, item: RowOptions) {
	const target = RowTarget(h, {href: `#${item.name}`, open: Function.identity}, {current: item.current})
	return TableRow(h, {busy: item.busy, key: item.name}).children(
		Cell(h, COLUMNS.name, {name: true}).children(
			Mark(h, {symbol: 'terminal'}),
			(item.toggle === true ? RowToggle(h, {open: true}) : target)
				.attr('data-force', item.force)
				.children(Text(h, {text: item.name})),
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

function nav(
	label: string,
	options: {readonly count?: number; readonly current?: boolean; readonly section?: string} = {}
) {
	return {
		count: Option.fromUndefinedOr(options.count),
		current: options.current === true,
		href: `#${label}`,
		label,
		mark: Option.none(),
		press: Option.none(),
		section: Option.fromUndefinedOr(options.section),
		share: Option.none(),
		symbol: Option.some('square.grid.2x2')
	} satisfies NavPage
}

function shell<M>(
	h: Html.H<M>,
	still: Press,
	options: {readonly list: PaneOptions<M>; readonly notice?: string; readonly pages: readonly NavPage[]}
) {
	return Shell(h, {
		app: 'deploy',
		back: Option.none(),
		detail: {content: () => Placeholder(h, 'Choose an app'), read: READY, title: ''},
		detailKey: Option.none(),
		list: options.list,
		name: 'Deploy',
		notice: options.notice,
		pages: options.pages,
		retry: still
	})
}

function bars<M>(h: Html.H<M>, options: {readonly held?: boolean; readonly slots?: number; readonly zero?: boolean}) {
	const slots = options.slots ?? 24
	const zero = options.zero === true
	return Bars(h, {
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
			{label: '−24 h', x: 0},
			{label: 'now', x: Number.decrement(slots)}
		],
		up: Array.makeBy(slots, index => ({
			color: 'var(--muted)',
			value: 40 + index,
			x: index,
			y: zero ? 0 : 0.3 + 0.6 * Math.abs(Math.sin(index / 4))
		}))
	})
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

function reader<M>(h: Html.H<M>, still: Press, options: {readonly alert?: string; readonly title?: string} = {}) {
	return Reader(h, {
		back: {href: '#', label: 'Series', press: still, symbol: 'chevron.left'},
		line: Option.some(
			Option.match(Option.fromUndefinedOr(options.alert), {
				onNone: () => ({alert: false, text: '3 of 20'}),
				onSome: text => ({alert: true, text})
			})
		),
		page: h.div.class('ui-reader-page').children(PageStatus(h, {symbol: 'doc.text', text: 'Page 3'})),
		title: options.title ?? 'Chapter 12'
	})
}

// A toast where the page would float it, so it sits in its case.
function toast<M>(h: Html.H<M>, options: Parameters<typeof Toast<M>>[1]) {
	return Toast(h, options).style({position: 'static', transform: 'none'})
}

// Every shared primitive in each state it has, forced so nothing needs a pointer, and under hostile data: empty, one, many, long and a failed read.
export function States<M>(h: Html.H<M>, still: Press, choose: ToolbarOptions['choose']) {
	return h.div.class('ui-gallery-board').children(
		h.h2.class('ui-gallery-title').children('States and data'),
		primitive(h, {
			data: [{label: 'long', view: Button(h).children('Remove every saved session from this machine')}],
			label: 'Button',
			none: 'No loading or failed state: a screen disables the button while its write runs and says what failed in a notice.',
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
						...Array.map(['1 h', '6 h', '24 h', '7 d', '30 d', '90 d', '1 y', 'All'], (label, index) =>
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
			label: 'Segmented',
			none: 'No disabled, loading or failed state: a filter with nothing in it shows its count of 0.',
			states: [
				{label: 'rest', view: segments(h)},
				...Array.map(PRESSES, press => ({label: press.label, view: segments(h, {force: press.force})}))
			]
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: search(h, {})},
				{label: 'long', view: search(h, {value: LONG})}
			],
			label: 'Search',
			none: 'No pressed, loading or failed state: a search that finds nothing shows the list’s empty state.',
			states: [
				{label: 'rest', view: search(h, {value: 'auth'})},
				{label: 'hovered', view: search(h, {force: 'hover', value: 'auth'})},
				{label: 'focused', view: search(h, {force: 'focus', value: 'auth'})},
				{label: 'disabled', view: search(h, {disabled: true, value: 'auth'})}
			]
		}),
		primitive(h, {
			data: [
				{label: 'empty', view: field(h, 'empty', {value: ''})},
				{label: 'long', view: field(h, 'long', {error: SENTENCE, value: LONG})}
			],
			label: 'Field · Input',
			none: 'No pressed or loading state: a form waits on its submit button.',
			states: [
				{label: 'rest', view: field(h, 'rest', {value: '8080'})},
				{label: 'hovered', view: field(h, 'hover', {force: 'hover', value: '8080'})},
				{label: 'focused', view: field(h, 'focus', {force: 'focus', value: '8080'})},
				{label: 'disabled', view: field(h, 'disabled', {disabled: true, value: '8080'})},
				{label: 'failed', view: field(h, 'failed', {error: 'Choose a port above 1024', value: '80'})}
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
							Control.cases.Command.make({id: 'add', label: 'Add a machine to the tailnet', primary: true})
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
				}
			],
			label: 'Mark · Avatar',
			none: 'Not interactive. A failed picture tells its caller, which falls back to the item’s symbol.',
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
				{label: 'empty', view: quantity(h, 0, capacityFigure(0), {label: 'Disk'})},
				{label: 'over', view: quantity(h, 1.4, capacityFigure(1433), {label: 'Disk', tone: 'error'})},
				{label: 'ring', view: row(h, meter(h, 0.25, {ring: true}), meter(h, 0.9, {ring: true, tone: 'error'}))}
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
				{label: 'one', view: table(h, 'one', [{name: 'Auth'}]), wide: true},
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
							read: PaneRead.Failed({message: 'Deploy is unreachable', retry: true}),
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
					label: 'rest · hovered · focused · pressed · current · expanded · loading · failed',
					view: table(h, 'states', [
						{name: 'rest'},
						{force: 'hover', name: 'hovered'},
						{force: 'focus', name: 'focused'},
						{force: 'hover active', name: 'pressed'},
						{current: true, name: 'current'},
						{name: 'expanded', toggle: true},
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
					label: 'many pages · long title',
					view: shell(h, still, {
						list: {
							content: () => table(h, 'shell', [{name: 'Auth'}]),
							read: READY,
							subtitle: '1,204 apps on 3 machines',
							title: 'Applications running on every machine in the tailnet'
						},
						pages: [
							nav('Apps', {count: 27, current: true}),
							...Array.makeBy(MANY, index => nav(`Page ${Number.increment(index)}`, {count: index * 7})),
							nav(LONG, {count: 1_204_312}),
							nav('Machine', {section: 'Machine'})
						]
					}),
					wide: true
				}
			],
			label: 'Shell',
			none: 'Sidebar pages have no disabled state. Its empty and failed reads are the Table’s above.',
			states: [
				{
					label: 'pages: current · hovered · focused · pressed — columns: loading',
					view: inside(h, {state: 'hover', target: "[href='#Jobs']"}).children(
						inside(h, {state: 'focus', target: "[href='#Logs']"}).children(
							inside(h, {state: 'hover active', target: "[href='#Traces']"}).children(
								Shell(h, {
									app: 'deploy',
									back: Option.none(),
									detail: {content: Function.constUndefined, read: PaneRead.Loading(), title: 'Auth'},
									detailKey: Option.none(),
									list: {content: Function.constUndefined, read: PaneRead.Loading(), title: 'Apps'},
									name: 'Deploy',
									pages: [nav('Apps', {count: 27, current: true}), nav('Jobs', {count: 4}), nav('Logs'), nav('Traces')],
									retry: still
								})
							)
						)
					),
					wide: true
				},
				{
					label: 'failed refresh: the mark in each bar opens why',
					view: shell(h, still, {
						list: {content: () => table(h, 'stale', [{name: 'Auth'}]), read: READY, title: 'Apps'},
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
				{label: 'failed', view: Readouts(h, 'failed', [{label: 'Errors', tone: 'error', value: '12'}])}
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
				{label: 'failed', view: Spark(h, {label: 'CPU', max: 100, points: WAVE, tone: 'error'})}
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
				{
					label: 'one',
					view: Timeline(h, 'Trip').children(Stop(h, {body: [h.b.children('Bern')], key: 'a', time: '07:58'}))
				},
				{
					label: 'many',
					view: Timeline(h, 'Trip').children(
						...Array.makeBy(8, index =>
							Stop(h, {
								body: [h.span.children(`Stop ${Number.increment(index)}`)],
								key: `${index}`,
								minor: index % 2 === 1,
								time: `07:${10 + index * 5}`
							})
						)
					)
				},
				{
					label: 'long · failed',
					view: Timeline(h, 'Trip').children(
						Stop(h, {
							body: [h.b.children(LONG), h.span.children(SENTENCE)],
							key: 'long',
							time: '07:02',
							tone: 'warning'
						}),
						Stop(h, {
							body: [h.b.children('Bern'), h.span.children('Cancelled')],
							key: 'x',
							time: '07:58',
							tone: 'error'
						})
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
				{label: 'stale', view: Notice(h, {text: 'Showing the last reading from 2 min ago', tone: 'warning'})},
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
				{label: 'failed', view: toast(h, {text: 'Sign-out was not confirmed', tone: 'error'})}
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
					label: 'page status',
					view: row(
						h,
						PageStatus(h, {symbol: 'exclamationmark.triangle', text: 'Retrying page 4', tone: 'warning'}),
						PageStatus(h, {symbol: 'exclamationmark.triangle', text: 'Page 4 did not load', tone: 'error'})
					)
				}
			],
			label: 'Reader',
			none: 'No disabled or loading state of its own: a page still loading is a PageStatus.',
			states: [
				{label: 'rest: the bar hides', view: reader(h, still)},
				{
					label: 'hovered',
					view: inside(h, {state: 'hover', target: '.ui-reader > .ui-head'}).children(reader(h, still))
				},
				{label: 'focused', view: inside(h, {state: 'focus', target: '.ui-back'}).children(reader(h, still))},
				{label: 'failed: an alert stays', view: reader(h, still, {alert: 'Page 4 did not load'})}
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
