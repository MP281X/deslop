import {Array, Duration, Number, Schema, Struct, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcPublic} from '@deslop/runtime/shared/auth'

export class PresenceError extends Schema.TaggedError<PresenceError, {readonly brand: unique symbol}>()(
	'PresenceError',
	{message: Schema.String}
) {}

// The room names each cursor; every page sees it, so it grants nothing.
export type VisitorId = typeof VisitorId.Type
export const VisitorId = pipe(Schema.NonEmptyString.check(Schema.isMaxLength(32)), Schema.brand('PortfolioVisitorId'))

// A visitor's cursor keeps one colour of the palette. Nothing is blue.
export const PREFERRED = ['#da702c', '#d0a215', '#3aa99f', '#dd5d63'] as const
export const ROOM_SIZE = 128

// A cursor moves 30 times a second, with a few moves on their way at once, so a slow network holds up none.
export const PACE = {spacing: Duration.millis(33), underway: 10}

export const GUEST_COOKIE = '__Host-deslop-portfolio-guest'

// Spread overflow around the hue circle, keeping only reds, greens and the warm shades between them, through teal.
const extraColors = pipe(
	Array.makeBy(2 * ROOM_SIZE, index => {
		function channel(phase: number) {
			return Number.round(144 + 78 * Math.cos(index * 2.399963229728653 + phase), 0)
		}
		return {blue: channel((2 * Math.PI) / 3), green: channel((-2 * Math.PI) / 3), red: channel(0)}
	}),
	Array.filter(colour => colour.blue <= colour.green),
	Array.take(ROOM_SIZE - PREFERRED.length),
	Array.map(colour => `#${(colour.red * 65_536 + colour.green * 256 + colour.blue).toString(16)}`)
)
export type Color = typeof Color.Type
export const Color = Schema.Literals([...PREFERRED, ...extraColors])

// The page a tab shows: the public profile, where cursors are drawn, or the printable CV, which joins without one.
export type Page = typeof Page.Type
export const Page = Schema.Literals(['profile', 'cv'])

// Anyone can send a cursor, and every page draws and resends it: positions stay on the viewport and labels stay short.
export class Visitor extends Schema.Class<Visitor, {readonly brand: unique symbol}>('portfolio/Visitor')({
	color: Color,
	id: VisitorId,
	// Whether they pointed in one of their open profiles; until then their cursor would wait in the middle of the text.
	isDrawn: Schema.Boolean,
	name: Schema.NonEmptyString.check(Schema.isMaxLength(39)),
	x: Schema.Finite.check(Schema.isBetween({maximum: 1, minimum: 0})),
	y: Schema.Finite.check(Schema.isBetween({maximum: 1, minimum: 0}))
}) {
	static withId(id: VisitorId) {
		return (visitor: Visitor) => visitor.id === id
	}
}

export type Visitors = typeof Visitors.Type
export const Visitors = Schema.Array(Visitor)

// The room's visitors, and `own`, the joining tab's cursor.
export class Scene extends Schema.Class<Scene, {readonly brand: unique symbol}>('portfolio/Scene')({
	own: VisitorId,
	visitors: Visitors
}) {}

export class MoveVisitor extends Schema.Class<MoveVisitor, {readonly brand: unique symbol}>('portfolio/MoveVisitor')(
	Struct.pick(Visitor.fields, ['x', 'y'])
) {
	// Moves under a quarter of a percent of the viewport are not sent.
	static isMeaningful(from: {readonly x: number; readonly y: number}, to: {readonly x: number; readonly y: number}) {
		return Math.hypot(to.x - from.x, to.y - from.y) >= 0.0025
	}
}

export class JoinVisitor extends Schema.Class<JoinVisitor, {readonly brand: unique symbol}>('portfolio/JoinVisitor')({
	at: Schema.OptionFromOptionalKey(MoveVisitor),
	color: Color,
	page: Page
}) {}

// The socket owns its cursor. Only the server names it.
export const PresenceRpcs = RpcGroup.make(
	Rpc.make('presence.join', {error: PresenceError, payload: JoinVisitor, stream: true, success: Scene}).middleware(
		RpcPublic
	),
	Rpc.make('presence.move', {error: PresenceError, payload: MoveVisitor}).middleware(RpcPublic)
)
