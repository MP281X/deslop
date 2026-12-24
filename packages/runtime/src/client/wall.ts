import {Array, Cause, Context, Effect, Equal, Function, Layer, Option, Schema, Stream, Struct} from 'effect'

import {AsyncResult, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Component, Router, Subscription, UiSchema} from 'effect/ui'

import {chooseRow} from '@deslop/components/model'
import {TileActionId, TileId, Wall} from '@deslop/components/wall'

import {shellApp} from '#client/app-shell.ts'
import {liveAtom} from '#client/live-stream.ts'
import {paneNotice, paneRead} from '#client/pane.ts'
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

	const live = liveAtom(shell, Client, 'wall.watch')
	const saved = yield* deviceView(shell, Wall, WallRoute, read => Option.map(read(live), wall => Wall.kept(wall)))
	return {
		account: shell.account,
		act: Effect.fnUntraced(function* (press: {readonly action: TileActionId; readonly tile: TileId}) {
			return yield* Context.get(yield* shell.writeContext(Client.runtime), Client)('wall.act', press)
		}),
		wall: saved.read(live, Option.some)
	}
})

class WallReads extends Context.Service<WallReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/runtime/client/wall/WallReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

class Act extends Command.Service<Act>()('Wall/Act', {args: {action: TileActionId, tile: TileId}, error: ActError}) {
	static readonly layer = this.toLayer(Effect.map(WallReads, reads => request => reads.act(request)))
}

// What a host mounts the screen on.
export const layerWall = Layer.provideMerge(Act.layer, WallReads.layer)

export function isTileOpen(route: WallRoute) {
	return WallRoute.isAnyOf(['Home'])(route) && Option.isSome(route.search.tile)
}

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead},
	Act: {action: TileActionId, tile: TileId},
	ActFailed: {text: Schema.String},
	Close: {},
	DismissFailure: {},
	Open: {tile: TileId},
	Route: {route: WallRoute},
	Wall: {result: WallRead}
})

function layoutOf(read: WallRead) {
	return Option.map(AsyncResult.value(read), wall => Array.map(Wall.drawn(wall), Struct.pick(['health', 'id'])))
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
				// Why the last press did nothing, until it is closed.
				failure: Schema.Option(Schema.String),
				// A tile opened from the wall leaves it behind for Back; one opened by a link has none.
				hasListBehind: Schema.Boolean,
				route: WallRoute,
				wall: WallRead
			}),
			name: 'Wall',
			props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: WallRoute})
		}).make({
			init: $ => ({
				account: AsyncResult.initial(),
				failure: Option.none(),
				hasListBehind: false,
				route: $.props.route,
				wall: AsyncResult.initial()
			}),
			parts: (p, model) => ({
				// The one thing the opened tile offers.
				act: p.part((el, event: string, actionOf: (payload: unknown) => Option.Option<string>) =>
					el.on(event, payload =>
						Option.getOrUndefined(
							Option.zipWith(actionOf(payload), model.route.search.tile, (action, tile) =>
								Message.Act({action: TileActionId.make(action), tile})
							)
						)
					)
				),
				chosen: p.part(
					chooseRow<Message>({
						back: Message.Close(),
						open: tile => Option.some(Message.Open({tile: TileId.make(tile)}))
					})
				),
				failure: model.failure,
				failureDismiss: p.part((el, event: string) => el.on(event, Message.DismissFailure())),
				notice: paneNotice([model.wall], name),
				opened: model.route.search.tile,
				read: paneRead([model.wall], {app: name, noun: name}),
				reads: [model.account, model.wall],
				routeMissing: WallRoute.isAnyOf(['NotFound'])(model.route),
				running: p.isRunning(Act),
				selection: {
					back: p.part((el, event: string) => el.on(event, Message.Close())),
					select: p.part((el, event: string, tile: string) => el.on(event, Message.Open({tile: TileId.make(tile)})))
				},
				wall: AsyncResult.value(model.wall)
			}),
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
					$.evolve({failure: Option.none()}).run(
						Command.match(Act.make(message), {
							onFailure: error => Message.ActFailed({text: error.message}),
							onSuccess: Function.constant(Component.noop)
						})
					),
				ActFailed: ($, message) => $.evolve({failure: Option.some(message.text)}),
				Close: $ => $.run(goBack($.model, WallRoute.Home({search: {tile: Option.none()}}), {tile: Option.none()})),
				DismissFailure: $ => $.evolve({failure: Option.none()}),
				Open: ($, message) => $.run(openItem($.model.route, isTileOpen, {tile: Option.some(message.tile)})),
				Route: ($, message) =>
					$.evolve({
						hasListBehind: isTileOpen(message.route) && ($.model.hasListBehind || !isTileOpen($.model.route)),
						route: message.route
					}).viewTransition(['design-wall']),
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
		workspace: Layer.empty
	})
}
