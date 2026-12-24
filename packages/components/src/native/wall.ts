import {Array, Function, Option, Predicate, Record, Schema, Struct, pipe} from 'effect'

import {nativeComponents} from './components.ts'
import {accountAlert} from './confirmation.ts'
import {overlay} from './design.ts'
import type {PhoneHost} from './grouped.ts'
import {chosenAct, encodeJson} from './rows.ts'
import {sidebarPage} from './sidebar.ts'
import {partView} from './states.ts'
import {packageView, system} from './swift-ui.ts'
import {NativeTheme, frame} from './theme.ts'
import type {Theme} from './theme.ts'

import {ACTION_FAILED, failureAlert} from '#src/shared/components.ts'
import {shellProblem} from '#src/shared/shell.ts'
import {APP_TINTS, iphonePalettes} from '#src/shared/tokens.ts'
import {Hour, Tile, TilePress, TileRemoval, Wall, plansOf, tileColor} from '#src/shared/wall.ts'
import type {WallScreenOptions} from '#src/shared/wall.ts'

// What stands on the accent, as on the web.
const ACTION_INK = {dark: '#06201f', light: '#ffffff'} as const

type WallViewEncoded = {
	readonly accent: string
	readonly failure: string
	readonly ink: string
	readonly narrow: string
	readonly notice: string
	readonly opened: string
	readonly running: boolean
	readonly tiles: string
	readonly wide: string
}

const wallView = packageView<WallViewEncoded>('WallView', {
	topAct: (node, payload: unknown, host) => host.fire(node, 'act', payload),
	topChoose: (node, payload: unknown, host) => host.fire(node, 'choose', payload),
	topDismiss: (node, payload: unknown, host) => host.fire(node, 'dismiss', payload),
	topRemove: (node, payload: unknown, host) => host.fire(node, 'remove', payload),
	topRetry: (node, payload: unknown, host) => host.fire(node, 'retry', payload)
})

function accentOf(app: string, theme: Theme) {
	return pipe(
		Record.get<string, {readonly dark: string; readonly light: string}>(APP_TINTS, app),
		Option.getOrElse(() => ({dark: iphonePalettes.dark.ink, light: iphonePalettes.light.ink})),
		Struct.get(theme.scheme)
	)
}

// What the page is drawn from.
export type WallPageOptions = {readonly app: string; readonly screen: WallScreenOptions}

// The opened tile, while the wall still has it.
function standing(screen: WallScreenOptions) {
	return pipe(
		screen.wall,
		Option.flatMap(wall => Wall.opened(wall, screen.opened)),
		Option.map(found => found.tile.id)
	)
}

// The last 24 hours of a tile or of one of its numbers.
function dayOf(hours: Tile['hours']) {
	return Array.map(hours, hour => ({
		health: hour.health,
		label: Option.getOrUndefined(hour.label),
		none: hour.much === 0,
		reach: Hour.reach(hour)
	}))
}

// A tile as the Swift view reads it, its colour already chosen.
function tileOf(tile: Tile, options: WallPageOptions, theme: Theme) {
	return {
		...Struct.pick(tile, ['dimmed', 'facts', 'figure', 'health', 'id', 'name', 'words']),
		action: Option.getOrUndefined(tile.action),
		cause: Option.getOrUndefined(tile.cause),
		color: Option.getOrUndefined(Option.map(tileColor(tile, options.app), Struct.get(theme.scheme))),
		hours: dayOf(tile.hours),
		icon: {
			...Option.getOrUndefined(Tile.picture(tile)),
			symbol: Option.getOrUndefined(Tile.symbol(tile)),
			// Its square is dark in both schemes.
			tint: Option.getOrUndefined(Option.map(tileColor(tile, options.app), Struct.get('dark')))
		},
		measures: Array.map(tile.measures, measure => ({
			...Struct.pick(measure, ['figure', 'words']),
			hours: dayOf(measure.hours)
		})),
		removal: Option.getOrUndefined(
			Option.map(tile.removal, removal => ({...TileRemoval.act(removal), id: removal.id, question: removal.question}))
		),
		spoken: Tile.spoken(tile),
		url: Option.getOrUndefined(tile.url)
	}
}

// The wall as its Swift view reads it.
function wallTiles(options: WallPageOptions, theme: Theme) {
	const wall = Option.getOrUndefined(options.screen.wall)
	if (Predicate.isUndefined(wall)) return system.Progress<never>()
	const opened = standing(options.screen)
	const plans = plansOf(wall, {opened: Option.isSome(opened)})
	const tiles = Array.map(Wall.drawn(wall), tile => ({
		...tileOf(tile, options, theme),
		held: Array.map(Wall.held(wall, tile.id), held => ({...tileOf(held, options, theme), held: []}))
	}))
	const view = wallView<never>()
		.key('wall')
		.prop('accent', accentOf(options.app, theme))
		.prop('failure', Option.getOrElse(options.screen.failure, Function.constant('')))
		.prop('ink', ACTION_INK[theme.scheme])
		.prop('narrow', encodeJson(plans.narrow))
		.prop('notice', Option.getOrElse(options.screen.notice, Function.constant('')))
		.prop('opened', Option.getOrElse(opened, Function.constant('')))
		.prop('running', options.screen.running)
		.prop('tiles', encodeJson(tiles))
		.prop('wide', encodeJson(plans.wide))
	const pressed = options.screen.remove(
		options.screen.act(view, 'act', Schema.decodeUnknownOption(TilePress)),
		'remove',
		chosenAct
	)
	return options.screen.failureDismiss(
		options.screen.retry(options.screen.chosen(pressed, 'choose'), 'retry'),
		'dismiss'
	)
}

// The whole screen of an iPhone app that is a wall: the account in the Duo's strip and the wall, or what its read stands at.
export function wallPage(h: PhoneHost, options: WallPageOptions) {
	return NativeTheme(h, theme =>
		Option.getOrElse(shellProblem(h, nativeComponents<never>(theme.scheme), options.screen), () =>
			h.view.style(frame(theme)).children(
				sidebarPage<never>(h, system, {
					accent: accentOf(options.app, theme),
					account: options.screen.accountSignOut,
					items: [],
					main: () =>
						partView<never>(system, {
							content: () => wallTiles(options, theme),
							read: options.screen.read,
							retry: options.screen.retry
						}),
					over:
						overlay(h, system, {
							// An opened tile says its own, over the sheet it stands in.
							sheet: Option.getOrUndefined(
								pipe(
									options.screen.failure,
									Option.filter(() => Option.isNone(standing(options.screen))),
									Option.map(cause =>
										failureAlert({cause, dismiss: options.screen.failureDismiss, title: ACTION_FAILED})
									)
								)
							)
						}) ?? accountAlert<never>(system, options.screen.accountSignOut),
					theme
				})
			)
		)
	)
}
