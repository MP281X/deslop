import {Array, Boolean, Function, Option, pipe} from 'effect'

import {updateBar} from '@deslop/components/native'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {hosted} from '@deslop/components/native/expo-ui'
import {unavailable} from '@deslop/components/native/navigation'
import {Rail} from '@deslop/components/native/rail'
import {pulling, refreshing} from '@deslop/components/native/refresh'
import {NO_SEPARATOR} from '@deslop/components/native/row-action'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {FLIGHTS, GLYPHS, MARK, When} from './screen.ts'
import type {Home} from './screen.ts'

import type {PhoneHost, PhoneUi} from '#itinerary/iphone.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}
const ONE_LINE = {$type: 'lineLimit', limit: 1, reservesSpace: false}
const PLAIN = {$type: 'buttonStyle', style: 'plain'}
// The whole row answers a tap, not only its text.
const HIT = {$type: 'contentShape', shape: 'rectangle'}
// A day row's height, which its stretch of the day's line fills edge to edge so the line runs unbroken from row to row.
const STEP_HEIGHT = 44
const GLYPH_HEIGHT = 22
const STRETCH = {
	$type: 'frame',
	alignment: 'top',
	idealHeight: (STEP_HEIGHT - GLYPH_HEIGHT) / 2,
	maxHeight: 10_000,
	minHeight: 0
}

type DayRow = NonNullable<Home['day']>[number]

function rounded(size: number, weight: string) {
	return {$type: 'font', design: 'rounded', size, weight}
}

function text(system: ExpoUi, value: string, modifiers: readonly object[]) {
	return system
		.Text<never>()
		.prop('text', value)
		.prop('modifiers', [ONE_LINE, ...modifiers])
}

function bar(system: ExpoUi, color: string, width: number, height: object) {
	return system
		.Stack<never>()
		.prop('modifiers', [{$type: 'frame', width}, height, {$type: 'background', style: {color, type: 'color'}}])
}

// Half the day's line between a step's mark and the row's edge, stretching to it however tall the row grows: dashed on the ground, solid while moving, with now a dot on it.
function segment(system: ExpoUi, kind: DayRow['above'], colors: {dot: string; line: string}, dot: boolean) {
	const line = Boolean.match(kind === 'moving', {
		onFalse: () =>
			system
				.Column<never>()
				.prop('spacing', 2.5)
				.prop('modifiers', [{$type: 'frame', width: 1.5}, STRETCH, {$type: 'clipShape', shape: 'rectangle'}])
				.children(
					...Boolean.match(kind === 'ground', {
						onFalse: Array.empty,
						onTrue: () =>
							Array.makeBy(12, index => bar(system, colors.line, 1.5, {$type: 'frame', height: 2}).key(`${index}`))
					})
				),
		onTrue: () => bar(system, colors.line, 2, STRETCH)
	})
	if (!dot) return line
	return system.Overlay<never>().children(
		line,
		system.Stack<never>().prop('modifiers', [
			{$type: 'frame', height: 7, width: 7},
			{$type: 'background', style: {color: colors.dot, type: 'color'}},
			{$type: 'clipShape', shape: 'circle'}
		])
	)
}

// A list row that is a system button, its label drawn by the children and named for VoiceOver by `name`.
function button(system: ExpoUi, key: string, name: string, modifiers: readonly object[] = []) {
	return system
		.Button<never>()
		.key(key)
		.prop('modifiers', [PLAIN, NO_SEPARATOR, {$type: 'accessibilityLabel', label: name}, ...modifiers])
}

// What is done fades.
function faded(done: boolean) {
	return {$type: 'opacity', value: Boolean.match(done, {onFalse: Function.constant(1), onTrue: Function.constant(0.4)})}
}

// What the iPhone opens on: the day as a list of its steps, the later legs below it, and the Duo's rail with the way to every leg, a ring that fills as the day's first departure nears and the range between upcoming and past.
export function TripsBoard(h: PhoneHost, system: ExpoUi, scheme: Scheme, screen: TripsScreen, components: PhoneUi) {
	const home = screen.home
	const upcoming = screen.when === 'upcoming'
	const shown = Boolean.match(upcoming, {onFalse: () => home?.past ?? [], onTrue: () => home?.later ?? []})
	const secondary = palettes[scheme].secondary
	const ink = palettes[scheme].ink
	const empty = Array.isReadonlyArrayEmpty(shown) && (!upcoming || home?.day === undefined)
	const children = [
		...Array.map(
			Option.toArray(
				Boolean.match(screen.local, {
					onFalse: () => Option.liftPredicate('Couldn’t refresh flights', () => screen.stale),
					onTrue: Function.constant(Option.some('Last known board · Not current'))
				})
			),
			line =>
				hosted(
					h,
					system,
					components.notice(
						h,
						line,
						Boolean.match(screen.local || screen.stale, {onFalse: Function.constUndefined, onTrue: () => screen.reload})
					)
				)
		),
		// A first read that failed keeps the rail and says so here, with Retry.
		screen.failure !== undefined &&
			unavailable(system, screen.failure, 'Retry', screen.reload).key('failed').prop('modifiers', [NO_SEPARATOR]),
		home === undefined &&
			screen.failure === undefined &&
			system
				.Progress<never>()
				.key('loading')
				.prop('modifiers', [NO_SEPARATOR, {$type: 'frame', alignment: 'center', maxWidth: 10_000}])
				.children(text(system, 'Loading trips', [{$type: 'font', size: 13}, SECONDARY])),
		// The day, one step a row on one line through them all: its time, its symbol on the line and what happens, the steps done faded and the next one bold, now a dot on the line.
		...pipe(
			home?.day ?? [],
			Array.filter(() => upcoming),
			Array.map(row =>
				screen.selection
					.select(
						button(system, row.key, `${row.time}, ${row.text}`, [
							{$type: 'listRowInsets', bottom: 0, leading: 16, top: 0, trailing: 16}
						]),
						'buttonPress',
						row.id
					)
					.children(
						system
							.Stack<never>()
							.prop('alignment', 'center')
							.prop('spacing', 8)
							.prop('modifiers', [
								{$type: 'frame', idealHeight: STEP_HEIGHT, maxHeight: 10_000, minHeight: STEP_HEIGHT},
								HIT
							])
							.children(
								text(system, row.time, [
									{$type: 'font', size: 13},
									SECONDARY,
									{$type: 'frame', alignment: 'leading', width: 44},
									faded(row.done)
								]),
								system
									.Column<never>()
									.prop('spacing', 0)
									.children(
										// Now sits in the half of the row on its side of the step.
										segment(system, row.above, {dot: ink, line: secondary}, row.now !== undefined && row.now < 0.5),
										system
											.Image<never>()
											.prop('systemName', row.glyph)
											.prop('size', 15)
											.prop('modifiers', [{$type: 'frame', height: GLYPH_HEIGHT, width: 22}, faded(row.done)]),
										segment(system, row.below, {dot: ink, line: secondary}, row.now !== undefined && row.now >= 0.5)
									),
								text(system, row.text, [
									{
										$type: 'font',
										size: 15,
										weight: Boolean.match(row.current, {
											onFalse: Function.constant('regular'),
											onTrue: Function.constant('bold')
										})
									},
									faded(row.done)
								]),
								system.Spacer<never>()
							)
					)
			)
		),
		home !== undefined &&
			empty &&
			unavailable(
				system,
				Boolean.match(upcoming, {
					onFalse: Function.constant('No past trips'),
					onTrue: Function.constant('No upcoming trips')
				}),
				Boolean.match(screen.local, {onFalse: Function.constant('Add booking'), onTrue: Function.constUndefined}),
				Boolean.match(screen.local, {onFalse: () => screen.paste, onTrue: Function.constUndefined})
			)
				.key('empty')
				.prop('modifiers', [NO_SEPARATOR]),
		...Array.map(shown, row =>
			screen.selection
				.select(button(system, row.id, `${row.route}, ${row.line}, ${row.date} ${row.clock}`), 'buttonPress', row.id)
				.children(
					system
						.Stack<never>()
						.prop('alignment', 'center')
						.prop('spacing', 12)
						.prop('modifiers', [
							HIT,
							{
								$type: 'opacity',
								value: Boolean.match(upcoming, {onFalse: Function.constant(0.6), onTrue: Function.constant(1)})
							}
						])
						.children(
							LogoTile<never>(system, {scheme, symbol: row.symbol, tint: secondary}),
							system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 2)
								.children(
									system
										.Stack<never>()
										.children(
											text(system, row.route, [rounded(16, 'semibold')]),
											system.Spacer<never>(),
											text(system, row.clock, [{$type: 'font', size: 15}, SECONDARY])
										),
									system
										.Stack<never>()
										.children(
											text(system, row.line, [{$type: 'font', size: 13}, SECONDARY]),
											system.Spacer<never>(),
											text(system, row.date, [{$type: 'font', size: 13}, SECONDARY])
										)
								)
						)
				)
		),
		home !== undefined &&
			!empty &&
			!screen.local &&
			screen.paste(button(system, 'add', 'Add booking'), 'buttonPress').children(
				system
					.Stack<never>()
					.prop('alignment', 'center')
					.prop('spacing', 12)
					.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000}, HIT])
					.children(
						LogoTile<never>(system, {scheme, symbol: 'plus', tint: secondary}),
						system
							.Column<never>()
							.prop('alignment', 'leading')
							.prop('spacing', 2)
							.children(
								text(system, 'Add booking', [rounded(16, 'semibold')]),
								text(system, 'Paste text or add an image or PDF', [{$type: 'font', size: 13}, SECONDARY])
							)
					)
			)
	]
	return h.view.style({flex: 1}).children(
		system
			.Host<never>()
			.prop('colorScheme', scheme)
			.style({flex: 1})
			.children(
				system.Navigation<never>().children(
					Rail<never>(
						system,
						{
							choose: screen.toolbar.choose,
							icon: {id: FLIGHTS, label: 'All flights', source: MARK},
							rings: [{fill: home?.fill ?? 0, symbol: GLYPHS.upcoming}],
							selected: pipe(
								When.literals,
								Array.findFirstIndex(when => when === screen.when),
								Option.getOrElse(Function.constant(0))
							),
							stops: Array.map(When.literals, when => ({glyph: GLYPHS[when], label: when}))
						},
						refreshing<never, never>(
							h,
							Option.getOrUndefined(
								Option.liftPredicate(pulling(screen.pull, screen.pulling).list, () => !screen.local)
							),
							bind => {
								const list = system
									.List<never>()
									.key('board')
									.prop('modifiers', [
										{$type: 'listStyle', style: 'plain'},
										// Rows come and go with the system's animation.
										{$type: 'animation', animatedValue: shown.length, animation: {type: 'default'}},
										...Boolean.match(bind === undefined, {onFalse: () => [{$type: 'refreshable'}], onTrue: Array.empty})
									])
								return (bind?.(list) ?? list).children(children)
							}
						)
					)
				)
			),
		updateBar(h, system)
	)
}
