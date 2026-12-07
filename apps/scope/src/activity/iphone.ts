import type {Native} from '@effect/ui-native'

import {Array, Number, Option, Schema, pipe} from 'effect'

import {navigationBarTitleDisplayMode, navigationTitle} from '@expo/ui/swift-ui/modifiers'
import {Dimensions} from 'react-native'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {updateBar} from '@deslop/components/native'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import type {Modifier} from '@deslop/components/native/host'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'
import {
	boardNavigation,
	placedToolbar,
	rangePicker,
	signOutOf,
	unavailable,
	withProfile
} from '@deslop/components/native/navigation'
import {Rail} from '@deslop/components/native/rail'
import {pulling, refreshing} from '@deslop/components/native/refresh'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {compactCountFormat} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'

import type {Activity} from './contract.ts'
import {
	appColor,
	appTextColor,
	barsOf,
	boardOf,
	figureText,
	figuresAt,
	groupsAt,
	indexOf,
	latencyLabel,
	MARKS,
	quiet,
	sourceMark
} from './screen.ts'
import type {Board} from './screen.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}
const TERTIARY = {$type: 'foregroundStyle', style: {hierarchical: 'tertiary', type: 'hierarchical'}}
const NUMERIC = {$type: 'contentTransition', transitionType: 'numericText'}
const ONE_LINE = {$type: 'lineLimit', limit: 1, reservesSpace: false}
// The gutter beside the charts: the scale above, each operation's logo below.
const GUTTER = 30
// The time axis under the chart, which its gutter leaves room for.
const AXIS = 18
const CHART_SHARE = 0.36

const boards = new WeakMap<Activity, Board>()
const drawings = new WeakMap<Board, {key: Scheme; value: ReturnType<typeof barsOf>}>()

function scaleText(system: ExpoUi, text: string, style: Modifier) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [
			{$type: 'font', size: 9, weight: 'semibold'},
			{$type: 'monospacedDigit'},
			ONE_LINE,
			{$type: 'minimumScaleFactor', factor: 0.7},
			style
		])
}

// An app's logo on the neutral tile every row shares, or a terminal glyph in the app's colour.
export function appTile(system: ExpoUi, scheme: Scheme, app: string, apps: readonly string[]) {
	return LogoTile<never>(system, {
		...Option.match(Option.fromUndefinedOr(sourceMark(app)), {onNone: () => ({}), onSome: source => ({source})}),
		scheme,
		symbol: 'terminal',
		tint: appTextColor(scheme, app, apps)
	})
}

function figure(system: ExpoUi, text: string, style: Modifier) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [{$type: 'monospacedDigit'}, style, NUMERIC])
}

type Content = Exclude<Native.NoTextInput<never>, readonly unknown[]>

// The range as Apple's labelled segmented control; the toolbar's range choice carries it as `range:`.
function range(options: Parameters<typeof ScopeBoard>[1]) {
	return rangePicker<never>(options.system, {
		choose: (el, event, idOf) =>
			options.screen.toolbar.choose(el, event, payload =>
				pipe(
					idOf(payload),
					Option.filter(Schema.is(TimeFrame)),
					Option.map(id => `range:${id}`)
				)
			),
		ranges: TimeFrame.literals,
		selected: options.screen.range
	})
}

// The rail beside the content, which stays while the board loads or fails: the app's icon and a ring for the failures.
function Frame(h: Native.H<never>, options: Parameters<typeof ScopeBoard>[1], content: Content, ring: number) {
	return withProfile<never>(h, options.system, signOutOf(Option.some(options.screen.toolbar)), profile =>
		h.view.style({flex: 1}).children(
			options.system
				.Host<never>()
				.prop('colorScheme', options.scheme)
				.style({flex: 1})
				.children(
					boardNavigation<never>(options.system).children(
						placedToolbar<never>(
							options.system,
							Rail<never>(
								options.system,
								{
									choose: options.screen.toolbar.choose,
									icon: {id: 'operations', label: 'All operations', source: MARKS.scope},
									rings: [{fill: ring, symbol: 'exclamationmark.triangle'}]
								},
								content
							),
							{
								profile,
								// The range is under the title; only the account's menu stands in the bar.
								toolbar: Option.some({...options.screen.toolbar, actions: []})
							}
						)
					)
				),
			updateBar(h, options.system)
		)
	)
}

// What a range that failed to read says above the last board, with Retry.
function failure(options: Parameters<typeof ScopeBoard>[1]) {
	return [
		options.system
			.Text<never>()
			.prop('text', options.screen.activityStatus ?? '')
			.prop('modifiers', [{$type: 'font', textStyle: 'body'}]),
		options.screen.retry(options.system.Button<never>().prop('label', 'Retry'), 'buttonPress')
	]
}

export function ScopeBoard(h: Native.H<never>, options: {scheme: Scheme; screen: ScopeScreen; system: ExpoUi}) {
	if (options.screen.activity === undefined) {
		// A first read that failed is Apple's empty-state view with Retry; one still on its way shows a progress view.
		return Frame(
			h,
			options,
			options.system
				.Column<never>()
				.prop('spacing', 12)
				.prop('modifiers', [
					navigationTitle('Scope'),
					navigationBarTitleDisplayMode('large'),
					{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000},
					{$type: 'padding', all: 16}
				])
				.children(
					range(options),
					options.screen.activityStatus === undefined
						? options.system
								.Progress<never>()
								.prop('modifiers', [{$type: 'accessibilityLabel', label: 'Loading activity'}])
						: unavailable(
								options.system,
								options.screen.activityStatus,
								Option.some({label: 'Retry', press: options.screen.retry}),
								'exclamationmark.triangle'
							)
				),
			0
		)
	}
	// A board's bars depend only on its readings and colours, so a tap redraws the figures and leaves the charts as they were.
	const board = boards.get(options.screen.activity) ?? boardOf(options.screen.activity)
	boards.set(options.screen.activity, board)
	const saved = drawings.get(board)
	const chart =
		saved?.key === options.scheme ? saved.value : barsOf(board, app => appColor(options.scheme, app, board.apps))
	drawings.set(board, {key: options.scheme, value: chart})
	const ticks = ticksOf(board, options.screen.activityRange)
	const readouts = Array.makeBy(board.moments.length, index => momentLabel(board, options.screen.activityRange, index))
	const system = options.system
	// A range just chosen leaves the board of the last one in place, its figures unread until the new range answers.
	const unread = options.screen.activityUnread
	// A board held from another range, or past a failed read, is dimmed and answers no tap.
	const dim = unread ? [{$type: 'opacity', value: 0.4}] : Array.empty()
	return BoardState(h, {
		key: options.screen.activityRange,
		props: {first: board.first, span: Option.none()},
		view: state => {
			const index = pipe(
				Option.fromUndefinedOr(state.slot),
				Option.filter(() => !unread),
				Option.flatMap(slot => indexOf(board, slot)),
				Option.getOrElse(() => board.peak)
			)
			const figures = figuresAt(board, index)
			const groups = groupsAt(board, index)
			const count = Number.sumAll(Array.map(groups, group => group.rows.length))
			const pane = state.height > 0 ? state.height : Dimensions.get('window').height * 0.85
			const chartHeight = pane * CHART_SHARE
			const rowHeight = Number.clamp((pane - chartHeight - 52 - 14 * count) / Number.max(count, 1), {
				maximum: 96,
				minimum: 56
			})
			const total = system
				.Stack<never>()
				.key('activity')
				.prop('spacing', 10)
				// A held chart takes no drag, so old data never answers the finger.
				.prop('modifiers', [{$type: 'frame', height: chartHeight}, ...dim, {$type: 'disabled', disabled: unread}])
				.children(
					system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 1)
						.prop('modifiers', [
							{$type: 'frame', alignment: 'topLeading', height: chartHeight - AXIS, width: GUTTER},
							{$type: 'padding', bottom: AXIS}
						])
						.children(
							scaleText(system, 'RUNS', SECONDARY),
							scaleText(system, figureText(compactCountFormat.format(chart.runsPeak), {unread}), TERTIARY),
							system.Spacer<never>(),
							scaleText(system, 'FAILED', SECONDARY),
							system.Spacer<never>(),
							scaleText(system, figureText(compactCountFormat.format(chart.failuresPeak), {unread}), TERTIARY)
						),
					MirrorChart<never>(
						{down: chart.total.down, readouts, slots: board.moments.length, ticks, up: chart.total.up},
						state.pick
					)
				)
			// The figures below read this moment.
			const moment = system
				.Text<never>()
				.prop('text', figureText(momentLabel(board, options.screen.activityRange, index), {unread}))
				.prop('modifiers', [{$type: 'font', size: 12, weight: 'semibold'}, {$type: 'monospacedDigit'}, SECONDARY])
			const error = palettes[options.scheme].error
			const sections = Array.map(groups, group => {
				const color = appTextColor(options.scheme, group.app, board.apps)
				const header = system
					.Stack<never>()
					.key(`app:${group.app}`)
					.prop('alignment', 'center')
					.prop('spacing', 10)
					.prop('modifiers', [
						{$type: 'padding', top: 6},
						{$type: 'accessibilityElement', children: 'combine'}
					])
					.children(
						appTile(system, options.scheme, group.app, board.apps),
						system
							.Text<never>()
							.prop('text', group.app)
							.prop('modifiers', [{$type: 'font', textStyle: 'headline'}, ONE_LINE]),
						system.Spacer<never>(),
						figure(system, `${figureText(compactCountFormat.format(group.runs), {unread})} runs`, {
							$type: 'foregroundStyle',
							style: {color, type: 'color'}
						}),
						figure(
							system,
							`${figureText(compactCountFormat.format(group.failures), {unread})} failed`,
							group.failures > 0 && !unread
								? {$type: 'foregroundStyle', style: {color: error, type: 'color'}}
								: SECONDARY
						)
					)
				const rows = Array.map(group.rows, row => {
					const drawn = chart.rows[row.at]
					const key = {app: row.app, name: row.name, runtime: row.runtime}
					// The row opens the operation, its chart too; a finger dragging across the chart only moves its rule.
					return options.screen.openOperation(
						system
							.Column<never>()
							.key(`${row.app}:${row.runtime}:${row.name}`)
							.prop('alignment', 'leading')
							.prop('spacing', 4)
							.prop('modifiers', [
								{$type: 'padding', leading: 40},
								{$type: 'frame', height: rowHeight},
								{$type: 'contentShape', shape: 'rectangle'},
								{$type: 'onTapGesture'}
							])
							.children(
								system
									.Stack<never>()
									.prop('spacing', 6)
									.prop('modifiers', [
										{$type: 'font', size: 14, weight: 'medium'},
										{$type: 'frame', height: 24}
									])
									.children(
										system.Text<never>().prop('text', row.name).prop('modifiers', [ONE_LINE]),
										system.Spacer<never>(),
										figure(system, figureText(compactCountFormat.format(row.runs), {unread}), {
											$type: 'foregroundStyle',
											style: {color, type: 'color'}
										}),
										figure(system, figureText(latencyLabel(row), {unread}), SECONDARY)
									),
								system
									.Stack<never>()
									.prop('modifiers', dim)
									.children(
										MirrorChart<never>(
											{
												down: drawn?.down ?? [],
												readouts,
												scrubs: !unread,
												slots: board.moments.length,
												ticks: [],
												up: drawn?.up ?? []
											},
											state.pick
										)
									)
							),
						'globalEvent',
						key
					)
				})
				return system
					.Column<never>()
					.key(group.app)
					.prop('alignment', 'leading')
					.prop('spacing', 6)
					.children(header, rows)
			})
			return Frame(
				h,
				options,
				state.measure(
					system
						.Column<never>()
						.prop('modifiers', [{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000}, {$type: 'onGeometryChange'}])
						.children(
							// A pull reads the activity again; the spinner holds until the read answers.
							refreshing(
								h,
								Option.some(pulling(options.screen.pull, {busy: options.screen.pulling}).list),
								bind => {
									const scroll = system
										.Scroll<never>()
										.prop('modifiers', [
											navigationTitle('Scope'),
											navigationBarTitleDisplayMode('large'),
											...(Option.isNone(bind) ? Array.empty() : [{$type: 'refreshable'}])
										])
									return Option.match(bind, {onNone: () => scroll, onSome: part => part(scroll)}).children(
										system
											.Column<never>()
											.prop('spacing', 14)
											.prop('modifiers', [{$type: 'padding', horizontal: 16, top: 8}])
											.children(
												range(options),
												// A range that failed to read leaves the board of the last one in place, the failure above it.
												options.screen.activityStatus !== undefined && failure(options),
												total,
												moment,
												quiet(board) && !unread
													? system.Text<never>().prop('text', 'No runs').prop('modifiers', [SECONDARY])
													: sections
											)
									)
								}
							)
						)
				),
				unread ? 0 : figures.ring
			)
		}
	})
}
