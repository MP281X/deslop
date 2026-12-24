import {
	Array,
	Cause,
	Context,
	Effect,
	Equal,
	Function,
	Layer,
	Option,
	Redacted,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Component, Router, Subscription, UiSchema} from 'effect/ui'

import {chooseRow} from '@deslop/components/model'
import {TileActionId, TileId, TilePress, TileRemoval, Wall} from '@deslop/components/wall'

import {shellApp} from '#client/app-shell.ts'
import {paneNotice, paneRead, readCause} from '#client/pane.ts'
import {Shell, observeRead} from '#client/shell.ts'
import {deviceView} from '#client/snapshot.ts'
import {goBack, openItem} from '#client/workspace.ts'
import {AuthError} from '#shared/auth.ts'
import {RpcStream} from '#shared/rpc.ts'
import {Account} from '#shared/schema.ts'
import {DateTimeUtcFromFiniteMillis} from '#shared/time.ts'
import {WallError, WallRoute, WallRpcs} from '#shared/wall.ts'

// The screen of an app that is one wall of tiles, on the web and the iPhone alike: its reads, what a tile does and the address of the one opened. The app only says its names; its server describes the wall.

export type ActError = typeof ActError.Type
export const ActError = Schema.Union([AuthError, RpcClientError.RpcClientError, WallError])

// An empty clipboard, or one the browser keeps from the page.
const NOTHING_PASTED = 'There was no text to paste. Copy it, then paste again.'

const PRESS = {press: TilePress, tile: TileId}

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})

export type WallRead = typeof WallRead.Type
export const WallRead = AsyncResult.Schema({
	error: Schema.Union([ActError, Schema.declare(Cause.isNoSuchElementError)]),
	success: Wall
})

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	class Client extends AtomRpc.Service<Client>()('Wall/Rpc', {
		group: WallRpcs.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const live = shell.stream(Client, call => call('wall.watch', undefined))
	const saved = yield* deviceView(shell, Wall, WallRoute, read => Option.map(read(live), wall => Wall.kept(wall)))
	return {
		account: shell.account,
		act: (input: Schema.Struct.Type<typeof PRESS>) =>
			shell.ask(Client, call =>
				call('wall.act', {...Struct.pick(input.press, ['action', 'pasted']), tile: input.tile})
			),
		wall: saved.read(live, Option.some)
	}
})

class WallReads extends Context.Service<WallReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/runtime/client/wall/WallReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

class Act extends Command.Service<Act>()('Wall/Act', {args: PRESS, error: ActError}) {
	static readonly layer = this.toLayer(Effect.map(WallReads, reads => request => reads.act(request)))
}

// What a host mounts the screen on.
export const layerWall = Layer.provideMerge(Act.layer, WallReads.layer)

export function isTileOpen(route: WallRoute) {
	return WallRoute.isAnyOf(['Home'])(route) && Option.isSome(route.search.tile)
}

// A native wall's choice: a tile opens, and none closes the one opened.
export function chooseTile<M>(choice: {readonly close: M; readonly open: (tile: TileId) => M}) {
	return chooseRow<M>({back: choice.close, open: tile => Option.some(choice.open(TileId.make(tile)))})
}

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead},
	Act: PRESS,
	ActFailed: {text: Schema.String},
	Ask: {asking: Schema.Boolean},
	Close: {},
	DismissFailure: {},
	Open: {tile: TileId},
	Remove: PRESS,
	Route: {route: WallRoute},
	Wall: {result: WallRead}
})

function layoutOf(read: WallRead) {
	return Option.map(AsyncResult.value(read), wall => Array.map(Wall.drawn(wall), Struct.pick(['health', 'id'])))
}

// A tile opened from the wall, or from the one that holds it, leaves that behind for Back; any other takes the place of the one before.
function leavesBehind(read: WallRead, from: Option.Option<TileId>, to: TileId) {
	return Option.match(from, {
		onNone: Function.constTrue,
		onSome: holder =>
			Option.exists(AsyncResult.value(read), wall => Array.some(Wall.held(wall, holder), held => held.id === to))
	})
}

// An app's root when its screen is a wall. `name` is what it is called, such as Scope.
export function wallApp(name: string) {
	return shellApp({
		every: '1 minute',
		name,
		props: Schema.Struct({route: WallRoute}),
		screen: Component.define({
			message: Message,
			model: Schema.Struct({
				account: AccountRead,
				// Whether the opened tile's removal waits for its answer.
				asking: Schema.Boolean,
				// The pages Back goes through, by the tile each had open: the wall has none, and a page opened by a link has nothing behind it.
				behind: Schema.Array(Schema.Option(TileId)),
				// Why the last press did nothing, until it is closed.
				failure: Schema.Option(Schema.String),
				route: WallRoute,
				wall: WallRead
			}),
			name: 'Wall',
			props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: WallRoute})
		}).make({
			init: $ => ({
				account: AsyncResult.initial(),
				asking: false,
				behind: [],
				failure: Option.none(),
				route: $.props.route,
				wall: AsyncResult.initial()
			}),
			parts: (p, model) => {
				const wall = AsyncResult.value(model.wall)
				return {
					act: p.part((el, event: string, pressOf: (payload: unknown) => Option.Option<TilePress>) =>
						el.on(event, payload =>
							Option.getOrUndefined(
								Option.zipWith(pressOf(payload), model.route.search.tile, (press, tile) => Message.Act({press, tile}))
							)
						)
					),
					ask: p.part((el, event: string) => el.on(event, Message.Ask({asking: true}))),
					chosen: p.part(chooseTile<Message>({close: Message.Close(), open: tile => Message.Open({tile})})),
					failure: model.failure,
					failureDismiss: p.part((el, event: string) => el.on(event, Message.DismissFailure())),
					notice: paneNotice([model.wall], name),
					opened: model.route.search.tile,
					question: pipe(
						wall,
						Option.filter(() => model.asking),
						Option.flatMap(found =>
							Array.findFirst(found.tiles, tile => Option.contains(model.route.search.tile, tile.id))
						),
						Option.flatMap(tile =>
							Option.map(tile.removal, removal => ({
								act: TileRemoval.act(removal),
								confirm: p.part((el, event: string) =>
									el.on(event, Message.Remove({press: TilePress.make({action: removal.id}), tile: tile.id}))
								),
								dismiss: p.part((el, event: string) => el.on(event, Message.Ask({asking: false}))),
								title: removal.question
							}))
						)
					),
					read: paneRead([model.wall], {app: name, noun: name}),
					reads: [model.account, model.wall],
					remove: p.part((el, event: string, actionOf: (payload: unknown) => Option.Option<string>) =>
						el.on(event, payload =>
							Option.getOrUndefined(
								Option.zipWith(actionOf(payload), model.route.search.tile, (action, tile) =>
									Message.Remove({press: TilePress.make({action: TileActionId.make(action)}), tile})
								)
							)
						)
					),
					routeMissing: WallRoute.isAnyOf(['NotFound'])(model.route),
					running: p.isRunning(Act),
					selection: {
						back: p.part((el, event: string) => el.on(event, Message.Close())),
						select: p.part((el, event: string, tile: string) => el.on(event, Message.Open({tile: TileId.make(tile)})))
					},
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
				Router.subscription(WallRoute, $.model.route, route => Message.Route({route}))
			],
			update: {
				Account: ($, message) => $.evolve({account: message.result}),
				Act: ($, message) =>
					Option.exists(message.press.pasted, text => String.isEmpty(Redacted.value(text)))
						? $.evolve({failure: Option.some(NOTHING_PASTED)})
						: $.evolve({failure: Option.none()}).run(
								Command.match(Act.make(message), {
									onFailure: error => Message.ActFailed({text: readCause(Cause.fail(error), name)}),
									onSuccess: Function.constant(Component.noop)
								})
							),
				ActFailed: ($, message) => $.evolve({failure: Option.some(message.text)}),
				Ask: ($, message) => $.evolve({asking: message.asking}),
				// The wall, however many tiles deep. Asked twice, as by a double click, it still goes back once.
				Close: $ =>
					$.evolve({behind: []}).run(
						...(Option.exists(Array.head($.model.behind), Option.isNone)
							? Array.map($.model.behind, () => Command.asNoop(Router.Back.make({})))
							: [
									goBack(
										{hasListBehind: false, route: $.model.route},
										WallRoute.Home({search: {tile: Option.none()}}),
										{tile: Option.none()}
									)
								])
					),
				DismissFailure: $ => $.evolve({failure: Option.none()}),
				Open: ($, message) =>
					Option.exists(Array.last($.model.behind), Option.contains(message.tile))
						? $.evolve({behind: Array.dropRight($.model.behind, 1)}).run(Command.asNoop(Router.Back.make({})))
						: $.run(
								openItem($.model.route, route => !leavesBehind($.model.wall, route.search.tile, message.tile), {
									tile: Option.some(message.tile)
								})
							),
				// What is gone leaves nothing to look at.
				Remove: ($, message) =>
					$.evolve({asking: false, failure: Option.none()}).run(
						Command.match(Act.make(message), {
							onFailure: error => Message.ActFailed({text: readCause(Cause.fail(error), name)}),
							onSuccess: () => Message.Close()
						})
					),
				Route: ($, message) =>
					$.evolve({
						asking: false,
						behind: Option.match(message.route.search.tile, {
							onNone: () => [],
							onSome: tile => {
								if (Option.exists(Array.last($.model.behind), Option.contains(tile))) {
									return Array.dropRight($.model.behind, 1)
								}
								return leavesBehind($.model.wall, $.model.route.search.tile, tile)
									? Array.append($.model.behind, $.model.route.search.tile)
									: $.model.behind
							}
						}),
						route: message.route
					}),
				// The wall is drawn anew only when what needs a look changes; figures change in place.
				Wall: ($, message) => {
					const step = $.evolve({wall: message.result})
					return Option.isNone(AsyncResult.value($.model.wall)) ||
						Equal.equals(layoutOf($.model.wall), layoutOf(message.result))
						? step
						: step.viewTransition(['design-page'])
				}
			}
		}),
		signInError: route => route.search.error,
		workspace: Layer.empty
	})
}
