import {Array, Number, String, Schema, Struct, pipe} from 'effect'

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

export const GUEST_COOKIE = '__Host-deslop-portfolio-guest'

// Spread overflow around the hue circle, keeping only reds, greens and the warm shades between them, through teal.
export const extraColors = pipe(
	Array.makeBy(2 * ROOM_SIZE, index => {
		const hue = index * 2.399963229728653
		function channel(phase: number) {
			return Number.round(144 + 78 * Math.cos(hue + phase), 0)
		}
		const red = channel(0)
		const green = channel((-2 * Math.PI) / 3)
		const blue = channel((2 * Math.PI) / 3)
		return {blue, green, hex: `#${String.padStart((red * 65_536 + green * 256 + blue).toString(16), 6, '0')}`, red}
	}),
	Array.filter(colour => colour.blue <= colour.green),
	Array.take(ROOM_SIZE - PREFERRED.length)
)
export type Color = typeof Color.Type
export const Color = Schema.Literals([...PREFERRED, ...Array.map(extraColors, Struct.get('hex'))])

// The page a tab shows: the public profile, where cursors are drawn, or the printable CV, which joins without one.
export type Page = typeof Page.Type
export const Page = Schema.Literals(['profile', 'cv'])

// Anyone can send a cursor, and every page draws and resends it: positions stay on the viewport and labels stay short.
export class Visitor extends Schema.Class<Visitor, {readonly brand: unique symbol}>('portfolio/Visitor')({
	color: Color,
	id: VisitorId,
	name: Schema.NonEmptyString.check(Schema.isMaxLength(39)),
	// Whether one of the visitor's tabs shows the profile, where their cursor is drawn.
	onProfile: Schema.Boolean,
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

// The room's visitors, the owner never among them, and `own`, the joining tab's cursor.
export class Scene extends Schema.Class<Scene, {readonly brand: unique symbol}>('portfolio/Scene')({
	own: VisitorId,
	visitors: Visitors
}) {}

export class MoveVisitor extends Schema.Class<MoveVisitor, {readonly brand: unique symbol}>('portfolio/MoveVisitor')(
	Struct.pick(Visitor.fields, ['x', 'y'])
) {
	// Moves under a quarter of a percent of the viewport are not sent.
	static isMeaningful(from: {readonly x: number; readonly y: number}, to: {readonly x: number; readonly y: number}) {
		const deltaX = to.x - from.x
		const deltaY = to.y - from.y
		return deltaX * deltaX + deltaY * deltaY >= 0.0025 * 0.0025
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
