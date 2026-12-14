import {Schema, Struct, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcPublic} from '@deslop/runtime/shared/auth'

export class PresenceError extends Schema.TaggedError<PresenceError, {readonly brand: unique symbol}>()(
	'PresenceError',
	{message: Schema.String}
) {}

// The room names each cursor; every page sees it, so it grants nothing.
export type VisitorId = typeof VisitorId.Type
export const VisitorId = pipe(Schema.NonEmptyString.check(Schema.isMaxLength(32)), Schema.brand('PortfolioVisitorId'))

// A tab's private guest key: tabs that hold it share one cursor, and no scene carries it.
export type GuestKey = typeof GuestKey.Type
export const GuestKey = pipe(Schema.String.check(Schema.isUUID(4)), Schema.brand('PortfolioGuestKey'))

// A visitor's cursor and trail stay in the same palette.
export type Color = typeof Color.Type
export const Color = Schema.Literals(['#da702c', '#d0a215', '#3aa99f', '#4385be', '#8b7ec8', '#ce5d97'])

// Anyone can send a cursor, and every page draws and resends it: positions stay on the viewport and labels stay short.
export class Visitor extends Schema.Class<Visitor, {readonly brand: unique symbol}>('portfolio/Visitor')({
	color: Color,
	id: VisitorId,
	name: Schema.NonEmptyString.check(Schema.isMaxLength(32)),
	x: Schema.Finite.check(Schema.isBetween({maximum: 1, minimum: 0})),
	y: Schema.Finite.check(Schema.isBetween({maximum: 1, minimum: 0}))
}) {
	// The cursor at another position, its identity and colour kept.
	static moved(visitor: Visitor, to: MoveVisitor) {
		return Visitor.make(Struct.assign(visitor, {x: to.x, y: to.y}))
	}

	static withId(id: VisitorId) {
		return (visitor: Visitor) => visitor.id === id
	}
}

export type Visitors = typeof Visitors.Type
export const Visitors = Schema.Array(Visitor)

// The room's cursors and the wandering server marks; only the visitors are tabs, and `own` is the joining tab's cursor.
export class Scene extends Schema.Class<Scene, {readonly brand: unique symbol}>('portfolio/Scene')({
	bots: Visitors,
	own: VisitorId,
	visitors: Visitors
}) {}

export class MoveVisitor extends Schema.Class<MoveVisitor, {readonly brand: unique symbol}>('portfolio/MoveVisitor')(
	Struct.pick(Visitor.fields, ['x', 'y'])
) {
	// Moves under a quarter of a percent of the viewport are neither sent nor drawn.
	static isMeaningful(from: {readonly x: number; readonly y: number}, to: {readonly x: number; readonly y: number}) {
		const deltaX = to.x - from.x
		const deltaY = to.y - from.y
		return deltaX * deltaX + deltaY * deltaY >= 0.0025 * 0.0025
	}
}

export class JoinVisitor extends Schema.Class<JoinVisitor, {readonly brand: unique symbol}>('portfolio/JoinVisitor')({
	...Struct.pick(Visitor.fields, ['color', 'name']),
	at: Schema.OptionFromOptionalKey(MoveVisitor),
	key: GuestKey
}) {}

// Visitors are guests, so the room needs no sign-in; a guest key, not the caller, decides whose cursor a socket moves.
export const PresenceRpcs = RpcGroup.make(
	Rpc.make('presence.join', {error: PresenceError, payload: JoinVisitor, stream: true, success: Scene}),
	Rpc.make('presence.move', {error: PresenceError, payload: MoveVisitor})
).middleware(RpcPublic)
