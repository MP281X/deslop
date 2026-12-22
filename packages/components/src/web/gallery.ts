import './system.css'

import {Array, Function, Number, Option, String, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import {Answer, AnswerLead, AnswerRows, AnswerTiles} from './answer.ts'
import {TagLink, TagRail} from './article.ts'
import {Axis, Bars, Moments, Plot, Spark, Stop, Timeline, Tracks, Tree, TreeRow, Waterfall} from './chart.ts'
import {Button, IconButton, Input, Field, Kbd, LinkButton, Search, SegmentButton, Segmented} from './controls.ts'
import {Block, BlockLabel, Code, Columns, Facts, Prose, Readout, Readouts, Stack} from './detail.ts'
import {Empty, Notice, Spinner, Toast} from './feedback.ts'
import {Flow} from './flow.ts'
import {GALLERY_SECTIONS, States, galleryAccount} from './gallery-states.ts'
import {Icon} from './icon.ts'
import {List} from './list.ts'
import {Shell, navSections} from './shell.ts'
import {Avatar, Chip, Mark, meter} from './status.ts'
import {Cell, Meta, RowFold, RowFoldGap, RowTarget, Swap, Table, TableGroup, TableRow, Text} from './table.ts'
import {Tiles} from './tiles.ts'
import {CodeRow, Journey, SeatTile, TripLeg, TripLegs} from './trip.ts'

import {deleteItem} from '#src/shared/components.ts'
import {Control} from '#src/shared/model.ts'
import type {Press, ToolbarOptions} from '#src/shared/model.ts'
import {LOADING, READY} from '#src/shared/panes.ts'
import type {Scheme} from '#src/shared/tokens.ts'
import {APP_TINTS, Tone} from '#src/shared/tokens.ts'

const COLUMNS = {
	cpu: {label: 'CPU', optional: true, width: 'minmax(64px, 160px)'},
	name: {label: 'Name', width: 'minmax(0, 1fr)'},
	status: {label: 'Status', width: 'max-content'}
} as const

const WAVE = Array.makeBy(60, index => Option.some(30 + 25 * Math.sin(index / 6) + (index % 7) * 3))

const GAPPED = Array.makeBy(60, index => (index > 20 && index < 28 ? Option.none() : Option.some((index * 37) % 90)))

const ROWS = [
	{cpu: WAVE, meta: '', name: 'Scope', tone: undefined},
	{cpu: GAPPED, meta: '3 restarts', name: 'Gateway', tone: 'warning'},
	{cpu: Array.makeBy(60, () => Option.none<number>()), meta: '', name: 'nightly-backup', tone: 'scheduled'},
	{cpu: WAVE, meta: 'Exited (1)', name: 'minecraft', tone: 'error'}
] as const

const NOTES = Array.map(Array.range(1, 200), number => ({id: `note-${number}`, title: `Note ${number}`}))

// A cover at a chapter's shape.
const COVER = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="112"><rect width="80" height="112" fill="gray"/></svg>')}`

const PROCESSES = [
	{depth: 0, expanded: true, name: 'node server.js'},
	{depth: 1, expanded: false, name: 'worker 1'},
	{depth: 1, expanded: undefined, name: 'worker 2'},
	{depth: 0, expanded: undefined, name: 'sqlite3'}
] as const

function unmoved(value: string) {
	return {tone: Option.none<Tone>(), value, was: Option.none<string>()}
}

// Every primitive in one scheme, at rest in an app's shell and then in each state it has and under hostile data: `vp run --filter @deslop/components gallery` stands the light and the dark side by side. `still` is the press every control gets and `choose` every menu's choice, neither going anywhere. A list and a chart's hover are components, so each is drawn under a key of its own.
export function Gallery<M>(h: Html.H<M>, scheme: Scheme, still: Press, choose: ToolbarOptions['choose']) {
	const controls = Block(h, {key: 'controls', label: 'Controls'}).children(
		BlockLabel(h, {label: 'Controls'}),
		Stack(h).children(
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
				SegmentButton(h, {count: 12, current: true, label: 'All'}),
				SegmentButton(h, {count: 3, current: false, label: 'Failing'}),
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
	)
	const status = Block(h, {key: 'status', label: 'Status'}).children(
		BlockLabel(h, {label: 'Status'}),
		h.div
			.class('ui-wrap')
			.children(Chip(h, {label: 'Plain'}), ...Array.map(Tone.literals, tone => Chip(h, {label: tone, tone}).key(tone))),
		h.div
			.class('ui-wrap')
			.children(
				Mark(h, {symbol: 'terminal'}),
				Mark(h, {symbol: 'globe'}),
				Mark(h, {symbol: 'clock'}),
				meter(h, 0.42, {label: 'Disk'}),
				meter(h, 0.91, {label: 'Memory', tone: 'error'})
			)
	)
	const table = Table(h, {
		columns: [COLUMNS.name, COLUMNS.status, COLUMNS.cpu],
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
						Cell(h, COLUMNS.status).children(
							Option.match(Option.fromUndefinedOr(row.tone), {
								onNone: Function.constUndefined,
								onSome: tone => Chip(h, {label: tone === 'scheduled' ? 'Next 03:00' : tone, tone})
							})
						),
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
	// A process tree: a parent open over its children, one closed, and a leaf in the place a disclosure would take, so the marks line up.
	const tree = Table(h, {
		columns: [COLUMNS.name, COLUMNS.cpu],
		key: 'tree',
		label: 'Processes',
		rows: Array.map(PROCESSES, process =>
			TableRow(h, {key: process.name}).children(
				Cell(h, COLUMNS.name, {depth: process.depth, name: true}).children(
					Option.match(Option.fromUndefinedOr(process.expanded), {
						onNone: () => RowFoldGap(h),
						onSome: expanded => RowFold(h, {expanded, label: `${expanded ? 'Collapse' : 'Expand'} ${process.name}`})
					}),
					Mark(h, {symbol: 'terminal'}),
					Text(h, {text: process.name})
				),
				Cell(h, COLUMNS.cpu).children(Spark(h, {label: `${process.name} CPU`, max: 100, points: WAVE}))
			)
		)
	})
	const charts = [
		Block(h, {key: 'tracks', label: 'Usage · 1h'}).children(
			Tracks(h, {
				axis: ['01:05', '01:35', '02:05'],
				key: 'tracks',
				label: 'Usage · 1h',
				tracks: [
					{
						chart: Spark(h, {
							label: 'CPU peak 73 %',
							max: 100,
							peak: {index: 48, tone: 'warning'},
							points: WAVE,
							track: true
						}),
						key: 'cpu',
						label: 'CPU',
						note: 'peak 73 %',
						tone: 'warning'
					},
					{
						chart: Spark(h, {label: 'RAM peak 2.1 GB', max: 90, points: GAPPED, track: true}),
						key: 'memory',
						label: 'RAM',
						note: 'peak 2.1 GB'
					},
					{
						chart: Moments(h, {
							at: [11.4, 29, 48.2],
							from: -0.5,
							label: 'Restarts, 3 in the last hour',
							slots: 60,
							to: 59.5,
							tone: 'error'
						}),
						key: 'restarts',
						label: 'Restarts',
						note: '3 in 1h',
						tone: 'error'
					}
				]
			})
		),
		Block(h, {key: 'readout', label: 'CPU · 1h'}).children(
			BlockLabel(h, {label: 'CPU · 1h'}),
			Readout(h, {context: 'peak at 01:45', value: '62 %'}),
			Spark(h, {bars: true, label: 'CPU, peak 62 %', max: 100, points: WAVE, tall: true}),
			Axis(h, ['01:05', '01:35', '02:05'])
		),
		Block(h, {key: 'readouts', label: 'Requests'}).children(
			BlockLabel(h, {label: 'Requests'}),
			Readouts(h, 'figures', [
				{
					chart: Spark(h, {bars: true, label: 'Count per minute', max: 100, points: WAVE}),
					label: 'Count',
					value: '1,204'
				},
				{
					chart: Spark(h, {bars: true, label: 'Errors per minute', max: 90, points: GAPPED, tone: 'error'}),
					label: 'Errors',
					tone: 'error',
					value: '12'
				},
				{label: 'p95', value: '182 ms'}
			]),
			Bars(h, {
				down: Array.makeBy(24, index => ({color: 'var(--error)', value: index % 5, x: index, y: (index % 5) / 20})),
				height: '96px',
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
		Block(h, {key: 'flow', label: 'Spend'}).children(
			BlockLabel(h, {label: 'Spend'}),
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
		Block(h, {key: 'waterfall', label: 'Trace'}).children(
			BlockLabel(h, {label: 'Trace'}),
			Waterfall.Root(h).children(
				Waterfall.Scale(h, {start: '0', ticks: ['50', '100', '150', '182'], unit: 'ms'}),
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
		Block(h, {key: 'tree', label: 'Processes'}).children(
			BlockLabel(h, {count: 3, label: 'Processes'}),
			Tree(h, 'Processes').children(
				TreeRow(h, {depth: 0, key: 'node', name: 'Node.js', symbol: 'terminal', trailing: '146 MB'}),
				TreeRow(h, {depth: 1, key: 'worker', meta: '--worker', name: 'Node.js', trailing: '48 MB'}),
				TreeRow(h, {depth: 1, key: 'caddy', name: 'caddy', trailing: '12 MB'})
			)
		),
		Block(h, {key: 'trip', label: 'Trip'}).children(
			Answer(h).children(
				AnswerLead(h, {
					note: {text: 'to Bern, 08:12, 1 change', tone: Option.none()},
					trouble: Option.some({text: '12 min late, platform changed', tone: Option.some('warning')}),
					value: {text: '24 min', tone: Option.none()}
				}),
				Journey(h, {
					end: 'Bern',
					label: 'Zürich HB 07:14 to Bern 08:12, change at Olten',
					rides: [
						{
							arrives: unmoved('07:40'),
							departs: {tone: Option.some('warning'), value: '07:14', was: Option.some('07:02')},
							from: {text: 'Zürich HB', tone: Option.none()},
							key: 'one',
							weight: 26
						},
						{
							arrives: unmoved('08:12'),
							departs: unmoved('07:44'),
							from: {text: 'Olten, 4 min', tone: Option.some('warning')},
							key: 'two',
							weight: 28
						}
					]
				}),
				TripLegs(h).children(
					TripLeg(h, {
						body: CodeRow(h).children(
							SeatTile(h, {name: 'Ada', seat: '61'}).key('ada'),
							SeatTile(h, {name: 'Noor', seat: '62'}).key('noor')
						),
						key: 'leg',
						label: 'IC 712, platform 9, was 7',
						places: 'Coach 4',
						post: Option.some({quiet: false, tone: Option.some('warning'), value: 'Platform 9', was: Option.some('7')}),
						symbol: 'tram.fill',
						title: 'IC 712'
					})
				)
			)
		),
		Block(h, {key: 'timeline', label: 'Timeline'}).children(
			BlockLabel(h, {label: 'Timeline'}),
			Timeline(h, 'Trip').children(
				Stop(h, {key: 'from', lines: ['Platform 7'], place: {name: 'Zürich HB'}, time: '07:02'}),
				Stop(h, {key: 'via', lines: ['Olten'], minor: true, time: '07:28'}),
				Stop(h, {key: 'to', lines: ['2 min late'], place: {name: 'Bern'}, time: '07:58', tone: 'warning'})
			)
		)
	]
	const feedback = Block(h, {key: 'feedback', label: 'Feedback'}).children(
		BlockLabel(h, {label: 'Feedback'}),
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
					trailing: Swap(h, {act: {label: 'Remove ada', press: still, text: 'Remove'}, rest: '~$8.70'})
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
			height: '160px',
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
			label: 'CPU, peak 40 %',
			marks: {at: [14, 27, 41, 53], tone: 'error'},
			series: [
				{key: 'machine', points: WAVE, quiet: true},
				{key: 'app', points: Array.map(WAVE, Option.map(Number.multiply(0.3))), tone: 'error'}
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
		]).key('rows'),
		AnswerTiles(
			h,
			Array.map(['211', '154', '210', '153'], label => ({alt: `Chapter ${label}`, key: label, label, src: COVER}))
		).key('tiles')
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
					content: () => [
						...charts,
						Block(h, {flush: true, key: 'facts', label: 'Details'}).children(
							BlockLabel(h, {label: 'Details'}),
							Facts(h, 'facts', [
								{label: 'Unit', value: 'deslop-scope.service'},
								{label: 'Port', value: '5101'},
								{label: 'Restarts', value: Text(h, {text: '3 in 1h', tone: 'warning'})}
							])
						),
						Block(h, {key: 'code', label: 'Command'}).children(
							BlockLabel(h, {label: 'Command'}),
							Code(h).children('node --env-file=.env dist/server.js')
						)
					],
					lead: Mark(h, {symbol: 'terminal'}),
					read: READY,
					status: Chip(h, {label: 'Failed', tone: 'error'}),
					title: 'Scope'
				},
				detailKey: Option.some('scope'),
				list: {
					content: () => [table, list('apps'), tree, controls, status, feedback],
					controls: Button(h, {variant: 'primary'}).children('Add'),
					filters: Segmented(h, 'Filter').children(
						SegmentButton(h, {count: 4, current: true, label: 'All'}),
						SegmentButton(h, {count: 1, current: false, label: 'Failing'})
					),
					read: READY,
					title: 'Apps',
					waiting: undefined
				},
				name: 'Deploy',
				retry: still,
				sections: navSections(GALLERY_SECTIONS, {
					current: 'apps',
					href: id => `#${id}`,
					line: id => ({figure: Option.some(id === 'machine' ? '3 %' : '27'), summary: Option.none()}),
					press: () => still
				})
			}),
			// One bar over the page: what narrows the list after the name, the range at its end, the list at the window's end.
			Shell(h, {
				account: galleryAccount(still),
				app: 'deploy',
				back: Option.none(),
				bar: true,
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
				retry: still,
				sections: []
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
			Shell(h, {
				account: {...galleryAccount(still), account: Option.none()},
				app: 'deploy',
				back: Option.none(),
				detail: {content: Function.constUndefined, read: LOADING, title: 'Loading'},
				detailKey: Option.none(),
				list: {content: Function.constUndefined, read: LOADING, title: 'Loading'},
				name: 'Deploy',
				retry: still,
				sections: navSections(GALLERY_SECTIONS, {current: 'machine', href: id => `#${id}`, press: () => still})
			}),
			Tiles(h, {
				key: `tiles:${scheme}`,
				label: 'Chapters',
				leads: true,
				rows: Array.take(NOTES, 12),
				shape: 5 / 7,
				tile: note => ({
					dimmed: note.id === 'note-9',
					end: note.id === 'note-1' ? 'page 5 of 12' : '21 Dec',
					href: `#${note.id}`,
					label: note.title,
					lead: '211',
					lost: still,
					open: link => link,
					progress: note.id === 'note-1' ? 0.4 : undefined,
					src: Option.liftPredicate(COVER, () => note.id !== 'note-4'),
					title: note.title
				})
			}),
			States(h, still, choose)
		)
}
