import {Array, Number, Option, Record, String, Schema, Struct, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {RpcPublic} from '@deslop/runtime/shared/auth'

import {SectionName} from '#profile/shared.ts'

export class PresenceError extends Schema.TaggedError<PresenceError, {readonly brand: unique symbol}>()(
	'PresenceError',
	{message: Schema.String}
) {}

// The room names each cursor; every page sees it, so it grants nothing.
export type VisitorId = typeof VisitorId.Type
export const VisitorId = pipe(Schema.NonEmptyString.check(Schema.isMaxLength(32)), Schema.brand('PortfolioVisitorId'))

// A visitor's cursor and trail stay in the same palette; the server bots hold two of its colours. Nothing is blue.
export const BOT_COLORS = ['#879a39', '#ce5d97'] as const
export const PREFERRED = ['#da702c', '#d0a215', '#3aa99f', '#8b7ec8'] as const
export const ROOM_SIZE = 128

// Keep the site's four original visitor colours first. Spread overflow around the hue circle, skipping the blues, hues 190–245° as the lint rule reads them.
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
	Array.filter(colour => {
		const top = Number.max(colour.blue, Number.max(colour.red, colour.green))
		const spread = top - Number.min(colour.blue, Number.min(colour.red, colour.green))
		return !Number.between(top === colour.blue && spread > 0 ? 240 + (60 * (colour.red - colour.green)) / spread : 0, {
			maximum: 245,
			minimum: 190
		})
	}),
	Array.take(ROOM_SIZE - PREFERRED.length)
)
export type Color = typeof Color.Type
export const Color = Schema.Literals([...PREFERRED, ...BOT_COLORS, ...Array.map(extraColors, Struct.get('hex'))])

// Anyone can send a cursor, and every page draws and resends it: positions stay on the viewport and labels stay short.
export class Visitor extends Schema.Class<Visitor, {readonly brand: unique symbol}>('portfolio/Visitor')({
	color: Color,
	github: Schema.Boolean,
	id: VisitorId,
	name: Schema.NonEmptyString.check(Schema.isMaxLength(39)),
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
	at: Schema.OptionFromOptionalKey(MoveVisitor),
	color: Color
}) {}

// The site a visitor came from, by name only: the page reduces the referrer to one of these before it leaves the browser.
export type ReferrerSite = typeof ReferrerSite.Type
export const ReferrerSite = Schema.Literals([
	'LinkedIn',
	'GitHub',
	'Google',
	'Bing',
	'DuckDuckGo',
	'X',
	'Reddit',
	'another site'
])

// What a visit says of itself while it lasts, and nothing more: where it came from, a phone or a computer, seconds read per section, and whether it opened or printed the CV. Held in memory for the visit only.
export class VisitReport extends Schema.Class<VisitReport, {readonly brand: unique symbol}>('portfolio/VisitReport')({
	device: Schema.Literals(['phone', 'computer']),
	opened: Schema.Boolean,
	printed: Schema.Boolean,
	referrer: Schema.OptionFromOptionalKey(ReferrerSite),
	sections: Schema.Record(SectionName, Schema.Finite.check(Schema.isBetween({maximum: 86_400, minimum: 0})))
}) {
	// Tabs of one visit add up: the longest read of each section, and whichever opened or printed the CV.
	static merge(previous: Option.Option<VisitReport>, next: VisitReport) {
		return Option.match(previous, {
			onNone: () => next,
			onSome: before =>
				VisitReport.make({
					device: next.device,
					opened: before.opened || next.opened,
					printed: before.printed || next.printed,
					referrer: Option.orElse(before.referrer, () => next.referrer),
					sections: Record.union(before.sections, next.sections, Number.max)
				})
		})
	}
}

// The socket owns its cursor. Only the server names it.
export const PresenceRpcs = RpcGroup.make(
	Rpc.make('presence.join', {error: PresenceError, payload: JoinVisitor, stream: true, success: Scene}),
	Rpc.make('presence.move', {error: PresenceError, payload: MoveVisitor}),
	Rpc.make('presence.report', {error: PresenceError, payload: VisitReport})
).middleware(RpcPublic)
