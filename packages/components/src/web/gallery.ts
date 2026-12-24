import './system.css'

import {Array, Function, Number, Option, Record, String, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Answer, AnswerLead, AnswerRows} from './answer.ts'
import {TagLink, TagRail} from './article.ts'
import {Bars, Plot, Spark, Waterfall} from './chart.ts'
import {Button, IconButton, Input, Field, Kbd, LinkButton, Search, SegmentButton, Segmented} from './controls.ts'
import {BlockLabel, Columns, Facts, Prose, Stack} from './detail.ts'
import {Empty, Notice, Spinner, Toast} from './feedback.ts'
import {Flow} from './flow.ts'
import {Icon} from './icon.ts'
import {List} from './list.ts'
import {Shell} from './shell.ts'
import type {AccountOptions} from './shell.ts'
import {Avatar, Mark, quantity} from './status.ts'
import {Cell, Meta, RowTarget, Table, TableGroup, TableRow, Text} from './table.ts'
import {Tiles} from './tiles.ts'
import {CodeTile, Line, LineChange, LineLead, LineRide, LineRow, LineStop, LineTrip, Ticket} from './trip.ts'
import type {RideOptions} from './trip.ts'
import {WallView} from './wall.ts'

import {deleteItem} from '#src/shared/components.ts'
import {percentFigure} from '#src/shared/format.ts'
import {Control, Profile, SignedIn} from '#src/shared/model.ts'
import type {Press, ToolbarOptions} from '#src/shared/model.ts'
import {LOADING, READY} from '#src/shared/panes.ts'
import type {Scheme} from '#src/shared/tokens.ts'
import {APP_TINTS} from '#src/shared/tokens.ts'
import {HOURS, Hour, Tile, TileId, TileMark, Wall} from '#src/shared/wall.ts'

const COLUMNS = {
	cpu: {label: 'CPU', optional: true, width: 'minmax(64px, 160px)'},
	memory: {end: true, label: 'Memory', width: 'max-content'},
	name: {label: 'Name', width: 'minmax(0, 1fr)'}
} as const

const WAVE = Array.makeBy(60, index => Option.some(30 + 25 * Math.sin(index / 6) + (index % 7) * 3))

const GAPPED = Array.makeBy(60, index => (index > 20 && index < 28 ? Option.none() : Option.some((index * 37) % 90)))

const ROWS = [
	{cpu: WAVE, memory: '420 MB', meta: '', name: 'Scope', tone: undefined},
	{cpu: GAPPED, memory: '96 MB', meta: '3 restarts', name: 'Gateway', tone: 'warning'},
	{
		cpu: Array.makeBy(60, () => Option.none<number>()),
		memory: '',
		meta: 'Next 03:00',
		name: 'nightly-backup',
		tone: undefined
	},
	{cpu: WAVE, memory: '', meta: 'Exited (1)', name: 'minecraft', tone: 'error'}
] as const

const NOTES = Array.map(Array.range(1, 200), number => ({id: `note-${number}`, title: `Note ${number}`}))

// A cover at a chapter's shape.
const COVER = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="112"><rect width="80" height="112" fill="gray"/></svg>')}`

const RIDE: RideOptions = {
	cells: [
		{label: 'Platform', value: '9'},
		{label: 'Coach', value: '4'},
		{label: 'Seat', value: '61'}
	],
	coach: Option.some('4'),
	departs: {tone: Option.some('warning'), value: '07:14'},
	duration: '26 min',
	facts: '',
	failed: Option.none(),
	number: 'IC 712',
	post: Option.some({label: 'Platform', seenAt: Option.none(), tone: Option.some('warning'), value: '9'}),
	seat: Option.some('61'),
	symbol: 'tram.fill'
}

const MARKS: Record.ReadonlyRecord<string, TileMark> = {
	openai: TileMark.cases.Brand.make({brand: 'openai'}),
	opencode: TileMark.cases.Brand.make({brand: 'opencode'}),
	phone: TileMark.cases.Symbol.make({symbol: 'iphone'})
}

// One tile failing, as a wall leads with it, beside a company's logo and a tile that holds two others.
const WALL = Wall.make({
	tiles: Array.map(['stash', 'opm', 'trips', 'openai', 'helpers', 'opencode', 'phone'], app => {
		const isBroken = app === 'stash'
		return Tile.make({
			facts: [{label: 'Route', value: 'GET /pictures'}],
			figure: '42',
			health: isBroken ? 'broken' : 'fine',
			hours: Array.makeBy(HOURS, at =>
				Hour.make(isBroken && at > 20 ? {health: 'broken', much: 2.5} : {health: 'fine', much: 1 + Math.sin(at / 2)})
			),
			id: TileId.make(app),
			mark: Record.get(MARKS, app),
			name: app,
			within: Option.liftPredicate(TileId.make('helpers'), () => app === 'opencode' || app === 'phone'),
			words: isBroken ? 'pictures lost' : 'runs today'
		})
	})
})

function galleryAccount(still: Press) {
	return {
		account: Option.some(
			SignedIn.make({profile: Option.some(Profile.make({avatar: Option.none(), name: 'Ada'})), signOut: true})
		),
		pending: false,
		press: still,
		signIn: still
	} satisfies AccountOptions
}

// The primitives of one kind under their name.
function part<M>(h: Html.H<M>, label: string, ...content: readonly View.Input<M>[]) {
	return Stack(h)
		.key(label)
		.children(BlockLabel(h, {label}), ...content)
}

// The primitives in one scheme, in an app's shell: `vp run --filter @deslop/components gallery` stands the light and the dark side by side. `still` is the press every control gets and `choose` every menu's choice, neither going anywhere. A list and a chart's hover are components, so each is drawn under a key of its own.
export function Gallery<M>(h: Html.H<M>, scheme: Scheme, still: Press, choose: ToolbarOptions['choose']) {
	const controls = part(
		h,
		'Controls',
		h.div
			.class('ui-wrap')
			.children(
				Button(h, {variant: 'primary'}).children('Add item'),
				Button(h).children('Cancel'),
				Button(h, {variant: 'ghost'}).children('Details'),
				Button(h, {variant: 'danger'}).children('Delete'),
				Button(h, {disabled: true}).children('Disabled'),
				LinkButton(h, {href: '#'}).children(Icon(h, 'arrow.down.circle'), 'Download'),
				IconButton(h, {label: 'Refresh', symbol: 'arrow.clockwise'}),
				IconButton(h, {danger: true, label: 'Delete', symbol: 'trash'}),
				IconButton(h, {label: 'Starred', pressed: true, symbol: 'eye'}),
				Kbd(h, '/')
			),
		Segmented(h, 'Filter').children(
			SegmentButton(h, {current: true, label: 'All'}),
			SegmentButton(h, {current: false, label: 'Failing'}),
			SegmentButton(h, {current: false, label: 'Jobs'})
		),
		Search(h, h.input.attrs({'aria-label': 'Search', placeholder: 'Search', type: 'search'}), {shortcut: '/'}),
		Field(h, {
			control: Input(h, {id: 'gallery-name'}).attr('value', 'deploy-caddy'),
			id: 'gallery-name',
			label: 'Name'
		}),
		Field(h, {
			control: Input(h, {id: 'gallery-port', invalid: true}).attr('value', '80'),
			error: 'Choose a port above 1024',
			id: 'gallery-port',
			label: 'Port'
		})
	)
	const status = part(
		h,
		'Status',
		h.div
			.class('ui-wrap')
			.children(
				Mark(h, {symbol: 'terminal'}),
				Mark(h, {symbol: 'globe'}),
				Mark(h, {symbol: 'clock'}),
				quantity(h, 0.42, percentFigure(42)),
				quantity(h, 0.91, percentFigure(91), {tone: 'error'})
			)
	)
	const table = Table(h, {
		columns: [COLUMNS.name, COLUMNS.memory, COLUMNS.cpu],
		groups: [
			TableGroup(h, {
				count: ROWS.length,
				key: 'apps',
				rows: Array.map(ROWS, (row, index) =>
					TableRow(h, {key: row.name}).children(
						Cell(h, COLUMNS.name, {name: true}).children(
							Mark(h, {symbol: 'terminal'}),
							RowTarget(h, {href: `#${row.name}`, open: link => link}, {current: index === 0}).children(row.name),
							// A line that reports a failure takes the error tone.
							Meta(h, row.meta, Option.none(), {tone: row.tone === 'error' ? 'error' : undefined})
						),
						Cell(h, COLUMNS.memory).children(Text(h, {text: row.memory})),
						Cell(h, COLUMNS.cpu).children(
							Spark(h, {
								label: `${row.name} CPU`,
								max: 100,
								points: row.cpu,
								tone: row.tone === 'error' ? 'error' : undefined
							})
						)
					)
				),
				title: 'Apps'
			})
		],
		key: 'table',
		label: 'Apps'
	})
	const charts = [
		part(
			h,
			'Requests',
			Bars(h, {
				down: Array.makeBy(24, index => ({color: 'var(--error)', value: index % 5, x: index, y: (index % 5) / 20})),
				hover: {
					key: `requests:${scheme}`,
					read: index => [
						{
							label: `${String.padStart(String.String(index), 2, '0')}:00`,
							note: index % 5 > 0 ? ({text: `${index % 5} denied`, tone: 'error'} as const) : undefined,
							value: `${40 + index} allowed`
						}
					]
				},
				label: 'Requests per hour',
				slots: 24,
				ticks: [
					{label: '−24h', x: 0},
					{label: '−12 h', x: 12},
					{label: 'now', x: 23}
				],
				up: Array.makeBy(24, index => ({
					color: 'var(--muted)',
					value: 40 + index,
					x: index,
					y: 0.3 + 0.6 * Math.abs(Math.sin(index / 4))
				}))
			})
		),
		part(
			h,
			'Spend',
			Flow(h, {
				bands: [
					[
						{active: true, end: 0.05, start: 0.05, tint: APP_TINTS.stash, width: 0.4},
						{active: false, end: 0.7, start: 0.45, tint: APP_TINTS.trips, width: 0.2}
					]
				],
				columns: [
					[
						{
							center: 0.35,
							href: '#stash',
							key: 'stash',
							label: 'Stash, $39.00',
							mark: {symbol: 'app'},
							title: 'Stash',
							value: '$39.00'
						}
					],
					[
						{
							center: 0.25,
							key: 'anthropic',
							label: 'Manage your Anthropic key, refused',
							mark: {brand: 'claude'},
							press: still,
							title: 'Anthropic',
							tone: 'error',
							value: 'Refused'
						},
						{
							center: 0.8,
							key: 'other',
							label: 'OpenCode, $24.30',
							mark: {symbol: 'terminal'},
							title: 'OpenCode',
							value: '$24.30'
						}
					]
				],
				label: 'Spend by app and key'
			})
		),
		part(
			h,
			'Trace',
			Waterfall.Root(h).children(
				Waterfall.Row(
					h,
					{depth: 0, left: 0, name: 'GET /api/apps', root: true, value: '182 ms', width: 1},
					Function.identity
				),
				Waterfall.Row(
					h,
					{depth: 1, left: 0.18, name: 'SELECT apps', root: false, state: 'error', value: '40 ms', width: 0.22},
					Function.identity
				),
				Waterfall.Fold(
					h,
					{
						depth: 1,
						key: 'fold',
						label: 'render apps, 12 ms at +150 ms',
						left: 0.82,
						name: 'render apps',
						open: true,
						root: false,
						value: '12 ms',
						width: 0.07
					},
					BlockLabel(h, {label: 'Opened in place, as in an MCP view'})
				)
			)
		),
		part(
			h,
			'Trip',
			Line(h, {
				tickets: [Ticket(h, {code: CodeTile(h, {label: 'Code', src: Option.none()}), ride: RIDE})],
				trips: [
					LineTrip(h, {key: 'next', leads: true, past: false, shown: true, today: true}).children(
						LineLead(h, {href: Option.none(), label: 'Leaves in', tone: Option.none(), value: '24 min'}),
						LineStop(h, {
							name: 'Zürich HB',
							past: false,
							post: RIDE.post,
							rail: 'now',
							starts: true,
							time: RIDE.departs
						}),
						LineRide(h, {past: false, rail: 'now', ride: RIDE}),
						LineStop(h, {
							name: 'Olten',
							past: false,
							post: Option.none(),
							rail: 'now',
							starts: false,
							time: {tone: Option.none(), value: '07:40'}
						}),
						LineChange(h, {text: '4 min to change', tone: Option.some('warning')})
					),
					LineTrip(h, {key: 'later', leads: false, past: false, shown: false, today: false}).children(
						LineRow(h, {
							alert: Option.none(),
							date: '24 Dec',
							href: '#later',
							label: '24 Dec, Bern to Olten, 09:04',
							open: false,
							shown: false,
							symbol: 'tram.fill',
							time: '09:04',
							title: 'Bern – Olten'
						})
					)
				]
			})
		)
	]
	const feedback = part(
		h,
		'Feedback',
		Notice(h, {text: 'Showing the last reading from 2m ago', tone: 'warning'}),
		Notice(h, {action: Button(h).children('Retry'), text: 'The machine did not answer', tone: 'error'}),
		Toast(h, {text: 'Saved'}).style({position: 'static', transform: 'none'}),
		Empty(h, {symbol: 'doc.text', title: 'Nothing saved yet'}),
		Empty(h, {
			cause: 'connect ECONNREFUSED',
			symbol: 'exclamationmark.triangle',
			title: 'Deploy is unreachable',
			tone: 'error'
		}),
		Spinner(h, 'Loading'),
		h.dialog
			.class('ui-dialog')
			.attrs({'aria-label': 'Delete item', open: ''})
			.style({position: 'static'})
			.children(
				h.h2.children('Delete item'),
				Prose(h).children(h.p.children('The note and its pictures are removed for good.')),
				h.div
					.class('ui-dialog-actions')
					.children(Button(h).children('Cancel'), Button(h, {variant: 'danger'}).children('Delete'))
			)
	)
	// Rows of any number under headings that stay on top, each offering its menu on a right click.
	function list(key: string) {
		return List(h, {
			columns: [
				{label: 'Name', width: 'minmax(0, 1fr)'},
				{end: true, label: 'Saved', width: '48px'}
			],
			current: key === 'page' ? Option.none() : Option.some('note-2'),
			groups: [
				{
					always: true,
					key: 'ada',
					menu: {choose, items: [deleteItem('remove:ada', {disabled: false})], label: 'ada'},
					rows: [],
					title: 'ada',
					trailing: '~$8.70'
				},
				{count: 200, key: 'notes', rows: NOTES, title: 'Notes'}
			],
			key: `${key}:${scheme}`,
			label: 'Notes',
			menu: note => ({
				choose,
				items: [
					Control.cases.Command.make({id: `copy:${note.id}`, label: 'Copy link', symbol: Option.some('link')}),
					deleteItem(`remove:${note.id}`, {disabled: false})
				],
				label: note.title
			}),
			row: note =>
				TableRow(h, {key: note.id}).children(
					Cell(h, {label: 'Name', width: 'minmax(0, 1fr)'}, {name: true}).children(
						RowTarget(
							h,
							{href: `#${note.id}`, open: link => link},
							{current: key !== 'page' && note.id === 'note-2'}
						).children(note.title)
					),
					Cell(h, {end: true, label: 'Saved', width: '48px'}).children(Text(h, {text: '2h'}))
				)
		})
	}
	function plot(key: string) {
		return Plot(h, {
			format: value => `${value}%`,
			hover: {
				key: `${key}:${scheme}`,
				read: slot =>
					pipe(
						Array.get(WAVE, slot),
						Option.flatten,
						Option.map(value => ({
							label: `21:${String.padStart(`${slot}`, 2, '0')}`,
							note: {text: `of ${Number.round(value, 0)}%`},
							value: `${Number.round(value / 3, 0)}%`
						})),
						Option.toArray
					)
			},
			label: 'CPU',
			series: [
				{key: 'machine', points: WAVE, quiet: true},
				{key: 'app', points: Array.map(WAVE, Option.map(Number.multiply(0.3))), starts: [14, 27, 41, 53], tone: 'error'}
			],
			slots: 60,
			ticks: [
				{label: '21:05', x: 0},
				{label: '21:35', x: 30},
				{label: '22:05', x: 59}
			],
			top: 100
		})
	}
	const answers = [
		AnswerRows(h, [
			{
				end: [Button(h).children('Deny'), Button(h, {variant: 'primary'}).children('Allow')],
				key: 'ada',
				lead: Avatar(h, {initial: 'A', url: Option.none()}),
				note: '2h',
				title: 'ada'
			},
			{
				end: '24m',
				key: 'note',
				lead: Mark(h, {symbol: 'link'}),
				line: 'example.com',
				title: 'A note with a title long enough that it has to end in an ellipsis on a narrow screen'
			}
		]).key('rows')
	]
	const page = Answer(h).children(
		AnswerLead(h, {
			end: 'trips.example.dev',
			named: true,
			note: {text: 'Restarted 4 times this hour', tone: Option.some('error')},
			value: {text: 'Trips', tone: Option.none()}
		}),
		Columns(h, {main: plot('page'), side: answers, sideLabel: 'Chapters'})
	)
	return h.section
		.key(scheme)
		.class('ui-gallery')
		.attrs({'aria-label': scheme, 'data-scheme': scheme})
		.style({colorScheme: scheme})
		.children(
			Shell(h, {
				account: galleryAccount(still),
				app: 'deploy',
				back: Option.some({href: '#', label: 'Apps', press: still}),
				detail: {
					content: () =>
						Answer(h).children(
							...charts,
							part(
								h,
								'Details',
								Facts(h, 'facts', [
									{label: 'Unit', value: 'deslop-scope.service'},
									{label: 'Port', value: '5101'},
									{label: 'Restarts', value: Text(h, {text: '3 in 1h', tone: 'warning'})}
								])
							)
						),
					read: READY,
					title: 'Scope'
				},
				detailKey: Option.some('scope'),
				list: {
					content: () => [table, list('apps'), Answer(h).key('parts').children(controls, status, feedback)],
					controls: Button(h, {variant: 'primary'}).children('Add'),
					filters: Segmented(h, 'Filter').children(
						SegmentButton(h, {current: true, label: 'All'}),
						SegmentButton(h, {current: false, label: 'Failing'})
					),
					read: READY,
					title: 'Apps',
					waiting: undefined
				},
				name: 'Deploy',
				retry: still
			}),
			// What narrows the list after the name, the range at the bar's end, the list at the window's end.
			Shell(h, {
				account: galleryAccount(still),
				app: 'deploy',
				back: Option.none(),
				beside: true,
				detail: {content: () => page, read: READY, title: 'Trips'},
				detailKey: Option.some('page'),
				list: {
					content: () => list('page'),
					controls: Segmented(h, 'Range').children(
						Array.map(['10m', '1h', '24h', '7d', '30d'], range =>
							SegmentButton(h, {current: range === '1h', label: range})
						)
					),
					filters: TagRail(h, 'Tags').children(
						Array.map(['All', 'design', 'ios', 'agents'], (tag, index) =>
							TagLink(h, {current: index === 0, href: `#${tag}`, label: tag})
						)
					),
					read: READY,
					title: 'Notes'
				},
				listAtEnd: true,
				name: 'Deploy',
				retry: still
			}),
			// An answer in T3 Code: the same parts with nothing around them.
			h.div
				.class('ui-mcp')
				.children(
					AnswerLead(h, {
						note: {text: 'restarted 4 times this hour, out of memory', tone: Option.some('error')},
						value: {text: 'Trips', tone: Option.none()}
					}),
					plot('answer'),
					answers
				),
			h.div.class('ui-mcp').children(WallView(h, {app: 'gateway', opened: Option.none(), wall: WALL})),
			Shell(h, {
				account: {...galleryAccount(still), account: Option.none()},
				app: 'deploy',
				back: Option.none(),
				detail: {content: Function.constUndefined, read: LOADING, title: 'Loading'},
				detailKey: Option.none(),
				list: {content: Function.constUndefined, read: LOADING, title: 'Loading'},
				name: 'Deploy',
				retry: still
			}),
			Tiles(h, {
				key: `tiles:${scheme}`,
				label: 'Chapters',
				leads: true,
				rows: Array.take(NOTES, 12),
				shape: 0.9,
				tile: note => ({
					badge: {label: '211', symbol: note.id === 'note-2' ? ('scroll' as const) : undefined},
					dimmed: note.id === 'note-9',
					fresh: note.id === 'note-2' || note.id === 'note-3',
					href: `#${note.id}`,
					label: note.title,
					lost: still,
					open: link => link,
					progress: note.id === 'note-1' ? 0.4 : undefined,
					src: Option.liftPredicate(COVER, () => note.id !== 'note-4'),
					title: note.title
				})
			})
		)
}
