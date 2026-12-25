import {Array, Function, HashSet, Option, Record, Schema, Struct, pipe} from 'effect'

import {nativeComponents} from './components.ts'
import {accountAlert, systemFailure} from './confirmation.ts'
import type {PhoneHost} from './pane.ts'
import {sidebarPage} from './sidebar.ts'
import {partView} from './states.ts'
import {packageView, system} from './swift-ui.ts'
import {NativeTheme, frame} from './theme.ts'
import type {Theme} from './theme.ts'
import {chosenAct, encodeJson, iconOf, tileData} from './tiles.ts'

import {failureAlert} from '#src/shared/components.ts'
import {appMarks} from '#src/shared/marks.ts'
import {PaneRead, READY} from '#src/shared/panes.ts'
import {shellProblem} from '#src/shared/shell.ts'
import {APP_TINTS, iphonePalettes} from '#src/shared/tokens.ts'
import {TilePress, Wall, partColor, plansOf, tileColor} from '#src/shared/wall.ts'
import type {Tile, WallScreenOptions} from '#src/shared/wall.ts'

// What stands on the accent, as on the web.
const ACTION_INK = {dark: '#000000', light: '#ffffff'} as const

type WallViewEncoded = {
	readonly accent: string
	readonly failure: string
	readonly ink: string
	readonly narrow: string
	readonly opened: string
	readonly running: boolean
	readonly tiles: string
	readonly wide: string
}

const wallView = packageView<WallViewEncoded>('WallView', ['act', 'choose', 'dismiss', 'remove'])

function accentOf(app: string, theme: Theme) {
	return pipe(
		Record.get<string, {readonly dark: string; readonly light: string}>(APP_TINTS, app),
		Option.getOrElse(() => ({dark: iphonePalettes.dark.ink, light: iphonePalettes.light.ink})),
		Struct.get(theme.scheme)
	)
}

const marks: Record.ReadonlyRecord<string, string> = appMarks

// What the page is drawn from.
export type WallPageOptions = {
	readonly app: string
	readonly screen: WallScreenOptions
	// The ids of its rows, where it draws rows of squares.
	readonly squares?: readonly string[] | undefined
}

// The opened tile, while the wall still has it.
function standing(screen: WallScreenOptions) {
	return pipe(
		screen.wall,
		Option.flatMap(wall => Wall.opened(wall, screen.opened)),
		Option.map(found => found.tile.id)
	)
}

// A tile as the Swift view reads it, its colour already chosen.
function tileOf(tile: Tile, options: WallPageOptions, theme: Theme) {
	const plain = tileData(tile)
	const color = tileColor(tile, options.app)
	// Its square is dark in both schemes.
	const tint = Option.getOrUndefined(Option.map(color, Struct.get('dark')))
	return {
		...plain,
		color: Option.getOrUndefined(Option.map(color, Struct.get(theme.scheme))),
		icon: {...plain.icon, tint},
		parts: Array.map(tile.parts, part => ({
			...Struct.pick(part, ['apart', 'name', 'share', 'value']),
			color: Option.getOrUndefined(Option.map(partColor(part), Struct.get(theme.scheme))),
			icon: Option.getOrUndefined(Option.map(part.mark, mark => ({...iconOf(mark), tint})))
		}))
	}
}

// The wall as its Swift view reads it.
function wallTiles(options: WallPageOptions, found: Wall, theme: Theme) {
	// The tiles fill the screen, so one more would move them all: what comes back while somebody looks waits until they look again, unless it needs a look or is opened.
	const wall = Wall.make({
		squares: found.squares,
		tiles: Array.filter(
			found.tiles,
			tile =>
				tile.health !== 'fine' ||
				Option.contains(options.screen.opened, tile.id) ||
				!HashSet.has(options.screen.resting, tile.id)
		)
	})
	const opened = standing(options.screen)
	const plans = plansOf(wall, opened)
	const squared = Option.isSome(wall.squares)
	const tiles = Array.map(squared ? Wall.ranked(wall, opened) : Wall.drawn(wall, opened), tile => ({
		...tileOf(tile, options, theme),
		...(squared && {
			cells: Option.getOrUndefined(Wall.cells(wall, tile)),
			// On the bare screen an icon stands without its dark square.
			mark: Option.getOrUndefined(Record.get(marks, tile.id)),
			spoken: Wall.spoken(wall, tile)
		}),
		held: Array.map(Wall.held(wall, tile.id), held => tileOf(held, options, theme))
	}))
	const view = wallView<never>()
		.key('wall')
		.prop('accent', accentOf(options.app, theme))
		.prop('failure', Option.getOrElse(options.screen.failure, Function.constant('')))
		.prop('ink', ACTION_INK[theme.scheme])
		.prop('narrow', encodeJson(plans.narrow))
		.prop('opened', Option.getOrElse(opened, Function.constant('')))
		.prop('running', options.screen.running)
		.prop('tiles', encodeJson(tiles))
		.prop('wide', encodeJson(plans.wide))
	const pressed = options.screen.remove(
		options.screen.act(view, 'act', Schema.decodeUnknownOption(TilePress), options.screen.opened),
		'remove',
		chosenAct
	)
	return options.screen.failureDismiss(options.screen.chosen(pressed, 'choose'), 'dismiss')
}

// The whole screen of an iPhone app that is a wall: the account in the Duo's strip and the wall, or what its read stands at.
export function wallPage(h: PhoneHost, options: WallPageOptions) {
	// Rows of squares stand from the start, quiet until their first answer.
	const wall = Option.orElse(options.screen.wall, () =>
		Option.map(Option.fromUndefinedOr(options.squares), ids => Wall.waiting(ids))
	)
	return NativeTheme(h, theme =>
		Option.getOrElse(shellProblem(h, nativeComponents<never>(theme.scheme), options.screen), () =>
			h.view.style(frame(theme)).children(
				sidebarPage<never>({
					accent: accentOf(options.app, theme),
					account: options.screen.accountSignOut,
					main: partView<never>(system, {
						content: () =>
							Option.match(wall, {
								onNone: () => system.Progress<never>(),
								onSome: found => wallTiles(options, found, theme)
							}),
						read: Option.isSome(wall) && PaneRead.is('Loading')(options.screen.read) ? READY : options.screen.read,
						retry: options.screen.retry
					}),
					notice: options.screen.notice,
					over:
						// An opened tile says its own, over the sheet it stands in.
						Option.getOrUndefined(
							pipe(
								options.screen.failure,
								Option.filter(() => Option.isNone(standing(options.screen))),
								Option.map(cause =>
									systemFailure<never>(system, failureAlert({cause, dismiss: options.screen.failureDismiss}))
								)
							)
						) ?? accountAlert<never>(system, options.screen.accountSignOut),
					retry: options.screen.retry
				})
			)
		)
	)
}
