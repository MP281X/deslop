import {
	Array,
	Cause,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	Function,
	HashSet,
	Layer,
	Option,
	Redacted,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {Command, Component, Router, Subscription, UiSchema, Query, UiRpc} from 'effect/ui'

import {chooseRow} from '@deslop/components/model'
import {PaneRead} from '@deslop/components/panes'
import {RANGE_DURATIONS, WALL_RANGE, WallRange} from '@deslop/components/range'
import {TileActionId, TileId, TilePress, TileRemoval, Wall} from '@deslop/components/wall'

import {shellApp} from '#client/app-shell.ts'
import {isLive} from '#client/live-stream.ts'
import {paneNotice, paneRead, readCause} from '#client/pane.ts'
import {WriteError} from '#client/protocol.ts'
import {AccountRead, Shell, observeRead} from '#client/shell.ts'
import {deviceView} from '#client/snapshot.ts'
import {NOWHERE, goBack, leadsNowhere, openItem} from '#client/workspace.ts'
import {AuthError} from '#shared/auth.ts'
import {RpcStream} from '#shared/rpc.ts'
import {DateTimeUtcFromFiniteMillis} from '#shared/time.ts'
import {WallError, WallRoute, WallRpcs} from '#shared/wall.ts'

// The screen of an app that is one wall of tiles, on the web and the iPhone alike: its reads, what a tile does and the address of the one opened. The app only says its names; its server describes the wall.

const ActError = Schema.Union([AuthError, WallError, WriteError])

// An empty clipboard, or one the browser keeps from the page.
const NOTHING_PASTED = 'There was no text to paste. Copy it, then paste again.'

// How long the wall may still be laid out anew after somebody came to look.
const SETTLES = Duration.seconds(3)

const PRESS = {press: TilePress, tile: TileId}

class Tiles extends Query.StreamService<Tiles>()('Wall/Tiles', {
	error: UiRpc.schemas({group: WallRpcs.user, tag: 'wall.watch'}).error,
	success: Wall
}) {}
export type WallRead = typeof WallRead.Type
const WallRead = AsyncResult.Schema(Tiles)

// Whether a page chooses how far back it looks.
export type WallOptions = {readonly ranges: boolean}

// The range an address asks for, the last hour where it names none; none at all in an app without them.
function rangeOf(route: WallRoute, options: WallOptions) {
	return pipe(
		route.search.range,
		Option.orElse(() => Option.some(WALL_RANGE)),
		Option.filter(() => options.ranges)
	)
}

const makeReads = Effect.fnUntraced(function* (options: WallOptions) {
	const shell = yield* Shell
	class Client extends AtomRpc.Service<Client>()('Wall/Rpc', {
		group: WallRpcs.user.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const registry = yield* AtomRegistry.AtomRegistry
	const router = yield* Router.Router
	const rangeAtom = Atom.keepAlive(
		Atom.make(
			pipe(
				WallRoute.parse(router.location().url),
				Option.flatMap(route => rangeOf(route, options)),
				Option.getOrUndefined
			)
		)
	)
	// Over another range what is shown stays until its first answer.
	const live = (yield* shell.stream(Client, Tiles, call =>
		Stream.mapAccum(
			call('wall.watch', {range: Option.fromUndefinedOr(registry.get(rangeAtom))}),
			Option.none<Wall>,
			(known, next) => {
				const wall = Wall.joined(known, next)
				return [Option.some(wall), [wall]]
			}
		)
	))({})
	yield* shell.connect(Client)
	const settled = Effect.sync(() => Option.map(AsyncResult.value(registry.get(live)), wall => Wall.resting(wall)))
	const saved = yield* deviceView(shell, Wall, WallRoute, read => Option.map(read(live), wall => Wall.kept(wall)))
	return {
		account: shell.account,
		act: (input: Schema.Struct.Type<typeof PRESS>) =>
			shell.write(Client, call =>
				call('wall.act', {...Struct.pick(input.press, ['action', 'pasted']), tile: input.tile})
			),
		look: (range: WallRange) =>
			Effect.sync(() => {
				if (registry.get(rangeAtom) === range) return
				registry.set(rangeAtom, range)
				registry.refresh(live)
			}),
		rangeAtom,
		// The tiles left out as quiet while somebody looks. As they come nothing is held, so each answer lays the wall out anew; a connection found dead on waking has answered again by the end of it.
		resting: Stream.switchMap(Atom.toStream(shell.looksAtom), () =>
			Stream.concat(
				Stream.succeed(Option.none<HashSet.HashSet<TileId>>()),
				Atom.toStream(live).pipe(
					Stream.filter(isLive),
					Stream.take(1),
					Stream.mapEffect(() => Effect.delay(settled, SETTLES))
				)
			)
		),
		wall: saved.read(live, Option.some)
	}
})

class WallReads extends Context.Service<WallReads>()('@deslop/runtime/client/wall/WallReads', {make: makeReads}) {
	static layer(options: WallOptions) {
		return Layer.effect(this, this.make(options))
	}
}

class Act extends Command.Service<Act>()('Wall/Act', {args: PRESS, error: ActError}) {
	static readonly layer = this.toLayer(Effect.map(WallReads, reads => request => reads.act(request)))
}

// A press may bring something else under the finger, so a second tap finds nothing to press for a moment.
class Settle extends Command.Service<Settle>()('Wall/Settle') {
	static readonly layer = this.toLayer(Effect.succeed(() => Effect.sleep('600 millis')))
}

// Asks for the wall over another range.
class Look extends Command.Service<Look>()('Wall/Look', {args: {range: WallRange}}) {
	static readonly layer = this.toLayer(Effect.map(WallReads, reads => request => reads.look(request.range)))
}

// What a host mounts the screen on.
export function layerWall(options: WallOptions) {
	return Layer.provideMerge(Layer.mergeAll(Act.layer, Look.layer, Settle.layer), WallReads.layer(options))
}

export function isTileOpen(route: WallRoute) {
	return WallRoute.isAnyOf(['Home'])(route) && Option.isSome(route.search.tile)
}

// A native wall's choice: a tile opens, and none closes the one opened.
export function chooseTile<M>(choice: {readonly close: M; readonly open: (tile: TileId) => M}) {
	return chooseRow<M>({back: choice.close, open: tile => Option.some(choice.open(TileId.make(tile)))})
}

// The range to light: the one asked for, or that of the wall still drawn while its server does not answer.
export function rangeShown(read: WallRead, asked: WallRange) {
	return pipe(
		AsyncResult.value(read),
		Option.filter(() => !isLive(read)),
		Option.flatMap(wall => Array.findFirst(wall.tiles, Struct.get('timeline'))),
		Option.flatMap(drawn =>
			Array.findFirst(WallRange.literals, id =>
				pipe(drawn.from, DateTime.distance(drawn.to), Duration.equals(RANGE_DURATIONS[id]))
			)
		),
		Option.getOrElse(Function.constant(asked))
	)
}

// A page of the history up to this one: its place there, and the tile it had open, none for the wall.
class PageBehind extends Schema.Class<PageBehind, {readonly brand: unique symbol}>(
	'@deslop/runtime/client/wall/PageBehind'
)({index: Schema.Int, tile: Schema.Option(TileId)}) {}

// Straight to it: Safari takes two steps back in a row for one.
function goTo(page: PageBehind) {
	return Command.asNoop(Router.Retry.make({attempt: Router.Attempt.members[2].make({index: page.index})}))
}

// The wall itself, in place of what the address names.
function toWall(route: WallRoute) {
	return goBack({hasListBehind: false, route}, WallRoute.Home({search: {tile: Option.none()}}), {tile: Option.none()})
}

// Writes the range shown into the address, in place of the one there.
function showRange(route: WallRoute, shown: Option.Option<WallRange>) {
	const range = Option.filter(shown, id => id !== WALL_RANGE)
	return Command.asNoop(Router.PatchSearch.make({history: 'replace', patch: {range}, route, scroll: false}))
}

type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead},
	Act: PRESS,
	ActFailed: {text: Schema.String},
	Ask: {tile: Schema.Option(TileId)},
	Behind: {behind: Schema.Array(PageBehind)},
	Close: {tile: Schema.Option(TileId)},
	DismissFailure: {},
	Open: {tile: TileId},
	Range: {range: WallRange},
	Remove: PRESS,
	Rest: {resting: Schema.Option(Schema.HashSet(TileId))},
	Route: {route: WallRoute},
	Shown: {range: Schema.Option(WallRange)},
	Wall: {result: WallRead}
})

// What a tile offers to end for good.
function removalOf(read: WallRead, id: TileId) {
	return pipe(
		AsyncResult.value(read),
		Option.flatMap(wall => Array.findFirst(wall.tiles, tile => tile.id === id)),
		Option.flatMap(Struct.get('removal'))
	)
}

// The removal asked about, and whose it is.
class Asking extends Schema.Class<Asking, {readonly brand: unique symbol}>('@deslop/runtime/client/wall/Asking')({
	removal: TileRemoval,
	tile: TileId
}) {}

// The tile a native action event names, falling back to `fallback`, so a swipe followed at once by Paste or Delete still hits that card.
function targetTile(payload: unknown, fallback: Option.Option<string>) {
	return pipe(
		Schema.decodeUnknownOption(Schema.Struct({tile: TileId}))(payload),
		Option.map(Struct.get('tile')),
		Option.orElse(() => Option.map(fallback, tile => TileId.make(tile)))
	)
}

// A question ends with what it is about, so its answer never removes what took its place.
export function stillAsked(asked: Option.Option<TileRemoval>, offered: Option.Option<TileRemoval>) {
	return Option.filter(asked, removal => Option.exists(offered, now => now.id === removal.id))
}

// An app's root when its screen is a wall. `name` is what it is called, such as Scope.
export function wallApp(name: string, options: WallOptions) {
	function failed(error: typeof ActError.Type) {
		return Message.ActFailed({text: readCause(Cause.fail(error), name)})
	}
	return shellApp({
		name,
		props: Schema.Struct({route: WallRoute}),
		screen: Component.define({
			message: Message,
			model: Schema.Struct({
				account: AccountRead,
				// A removal while it waits for its answer.
				asking: Schema.Option(Asking),
				// None behind a page opened by a link.
				behind: Schema.Array(PageBehind),
				// Why the last press did nothing, until it is closed.
				failure: Schema.Option(Schema.String),
				// How far back it looks, whichever page of it is shown; none in an app without ranges.
				range: Schema.Option(WallRange),
				// The tiles that were quiet when somebody came to look, once the wall stands.
				resting: Schema.Option(Schema.HashSet(TileId)),
				route: WallRoute,
				wall: WallRead
			}),
			name: 'Wall',
			props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: WallRoute})
		}).make({
			init: $ => ({
				account: AsyncResult.initial(),
				asking: Option.none(),
				behind: [],
				failure: Option.none(),
				range: rangeOf($.props.route, options),
				resting: Option.none(),
				route: $.props.route,
				wall: AsyncResult.initial()
			}),
			parts: (p, model) => {
				const wall = Option.map(AsyncResult.value(model.wall), found =>
					Option.match(model.resting, {onNone: Function.constant(found), onSome: ids => Wall.seated(found, ids)})
				)
				const chooseRange = p.part((el, event: string, rangeIn: (payload: unknown) => Option.Option<WallRange>) =>
					el.on(event, payload => Option.getOrUndefined(Option.map(rangeIn(payload), range => Message.Range({range}))))
				)
				const read = paneRead([model.wall], {app: name, noun: name})
				return {
					act: p.part(
						(el, event: string, pressOf: (payload: unknown) => Option.Option<TilePress>, on: Option.Option<string>) =>
							el.on(event, payload =>
								Option.getOrUndefined(
									Option.zipWith(pressOf(payload), targetTile(payload, on), (press, tile) => Message.Act({press, tile}))
								)
							)
					),
					ask: p.part((el, event: string, tile: string) =>
						el.on(event, Message.Ask({tile: Option.some(TileId.make(tile))}))
					),
					chosen: p.part(
						chooseTile<Message>({close: Message.Close({tile: Option.none()}), open: tile => Message.Open({tile})})
					),
					// A sign-in that failed here while another still stands comes back to the wall.
					failure: Option.orElse(model.failure, () => model.route.search.error),
					failureDismiss: p.part((el, event: string) => el.on(event, Message.DismissFailure())),
					notice: paneNotice([model.wall], name),
					opened: model.route.search.tile,
					question: Option.map(model.asking, asked => ({
						act: TileRemoval.act(asked.removal),
						confirm: p.part((el, event: string) =>
							el.on(event, Message.Remove({press: TilePress.make({action: asked.removal.id}), tile: asked.tile}))
						),
						dismiss: p.part((el, event: string) => el.on(event, Message.Ask({tile: Option.none()}))),
						title: asked.removal.question
					})),
					range: Option.map(model.range, asked => ({choose: chooseRange, shown: rangeShown(model.wall, asked)})),
					read,
					reads: [model.account, model.wall],
					remove: p.part((el, event: string, actionOf: (payload: unknown) => Option.Option<string>) =>
						el.on(event, payload =>
							Option.getOrUndefined(
								Option.zipWith(actionOf(payload), targetTile(payload, model.route.search.tile), (action, tile) =>
									Message.Remove({press: TilePress.make({action: TileActionId.make(action)}), tile})
								)
							)
						)
					),
					resting: Option.getOrElse(model.resting, HashSet.empty<TileId>),
					routeMissing: WallRoute.isAnyOf(['NotFound'])(model.route),
					running: p.isRunning(Act) || p.isRunning(Settle),
					selection: {
						back: p.part((el, event: string) => el.on(event, Message.Close({tile: Option.none()}))),
						select: p.part((el, event: string, tile: string) => el.on(event, Message.Open({tile: TileId.make(tile)})))
					},
					shown: Option.liftPredicate([model.wall], () => PaneRead.is('Ready')(read)),
					wall
				}
			},
			subscriptions: $ => [
				Subscription.make(
					'account',
					Stream.unwrap(WallReads.useSync(reads => observeRead(reads.account, result => Message.Account({result}))))
				),
				Subscription.make(
					'wall',
					Stream.unwrap(WallReads.useSync(reads => observeRead(reads.wall, result => Message.Wall({result}))))
				),
				Subscription.make(
					'range',
					Stream.unwrap(
						WallReads.useSync(reads =>
							Stream.map(Atom.toStream(reads.rangeAtom), range => Message.Shown({range: Option.fromUndefinedOr(range)}))
						)
					)
				),
				Subscription.make(
					'resting',
					Stream.unwrap(WallReads.useSync(reads => Stream.map(reads.resting, resting => Message.Rest({resting}))))
				),
				Router.subscription(WallRoute, $.model.route, route => Message.Route({route})),
				Subscription.make(
					'history',
					Stream.unwrap(
						Router.Router.useSync(router =>
							router.changes.pipe(
								Stream.scan(Array.empty<PageBehind>, (pages, location) =>
									pipe(
										pages,
										Array.filter(page => page.index < location.index),
										Array.append(
											PageBehind.make({
												index: location.index,
												tile: Option.flatMap(WallRoute.parse(location.url), route => route.search.tile)
											})
										)
									)
								),
								Stream.map(pages => Message.Behind({behind: Array.dropRight(pages, 1)}))
							)
						)
					)
				)
			],
			update: {
				Account: ($, message) => $.evolve({account: message.result}),
				Act: ($, message) =>
					Option.exists(message.press.pasted, text => String.isEmpty(Redacted.value(text)))
						? $.evolve({failure: Option.some(NOTHING_PASTED)})
						: $.evolve({failure: Option.none()}).run(
								Command.match(Act.make(message), {onFailure: failed, onSuccess: Function.constant(Component.noop)}),
								Command.asNoop(Settle.make())
							),
				ActFailed: ($, message) => $.evolve({failure: Option.some(message.text)}),
				Ask: ($, message) =>
					$.evolve({
						asking: Option.flatMap(message.tile, tile =>
							Option.map(removalOf($.model.wall, tile), removal => Asking.make({removal, tile}))
						)
					}),
				Behind: ($, message) => $.evolve({behind: message.behind}),
				// The wall, however many tiles deep. Asked twice, as by a double click, it still goes back once.
				Close: ($, message) =>
					Option.isSome(message.tile) && !Equal.equals(message.tile, $.model.route.search.tile)
						? $
						: $.evolve({behind: []}).run(
								pipe(
									$.model.behind,
									Array.findLast(page => Option.isNone(page.tile)),
									Option.match({onNone: () => toWall($.model.route), onSome: goTo})
								)
							),
				DismissFailure: $ =>
					$.evolve({failure: Option.none()}).run(
						Command.asNoop(
							Router.PatchSearch.make({
								history: 'replace',
								patch: {error: Option.none()},
								route: $.model.route,
								scroll: false
							})
						)
					),
				// A tile opened from the wall, or from the one that holds it, leaves that behind for Back; any other takes the place of the one before.
				Open: ($, message) =>
					pipe(
						Array.last($.model.behind),
						Option.filter(page => Option.contains(page.tile, message.tile)),
						Option.match({
							onNone: () =>
								$.run(
									openItem(
										$.model.route,
										route =>
											Option.exists(
												route.search.tile,
												holder =>
													!Option.exists(AsyncResult.value($.model.wall), wall =>
														pipe(Wall.held(wall, holder), Array.map(Struct.get('id')), Array.contains(message.tile))
													)
											),
										{tile: Option.some(message.tile)}
									)
								),
							onSome: page => $.evolve({behind: Array.dropRight($.model.behind, 1)}).run(goTo(page))
						})
					),
				Range: ($, message) => $.run(Look.make(message)),
				Remove: ($, message) =>
					$.evolve({asking: Option.none(), failure: Option.none()}).run(
						Command.match(Act.make(message), {
							onFailure: failed,
							onSuccess: () => Message.Close({tile: Option.some(message.tile)})
						}),
						Command.asNoop(Settle.make())
					),
				Rest: ($, message) => $.evolve({resting: message.resting}),
				// Why a press did nothing goes with the tile it was in; a link that led nowhere is said on the wall it led back to.
				Route: ($, message) => {
					const step = $.evolve({
						asking: Option.none(),
						failure: Option.filter($.model.failure, text => text === NOWHERE),
						route: message.route
					})
					// Back to a page from before the range was chosen, it stays the one shown.
					return Equal.equals(rangeOf(message.route, options), $.model.range)
						? step
						: step.run(showRange(message.route, $.model.range))
				},
				// Said by the reads, which outlive a screen started anew, such as after signing in again.
				Shown: ($, message) => {
					const step = $.evolve({range: message.range})
					return Equal.equals(rangeOf($.model.route, options), message.range)
						? step
						: step.run(showRange($.model.route, message.range))
				},
				Wall: ($, message) => {
					const step = $.evolve({
						asking: Option.filter($.model.asking, asked =>
							Option.isSome(stillAsked(Option.some(asked.removal), removalOf(message.result, asked.tile)))
						),
						wall: message.result
					})
					if (
						leadsNowhere($.model.route.search.tile, {after: message.result, before: $.model.wall}, (wall, id) =>
							Array.some(wall.tiles, tile => tile.id === id)
						)
					) {
						return step.evolve({failure: Option.some(NOWHERE)}).run(toWall($.model.route))
					}
					return step
				}
			}
		}),
		signInError: route => route.search.error
	})
}
