import {Array, Number, Option, Record, String, Schema, Struct, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'

import {AuthError, RpcAdmin, RpcMember, RpcPublic} from '@deslop/runtime/shared/auth'

import {SectionName} from '#profile/shared.ts'

export class PresenceError extends Schema.TaggedError<PresenceError, {readonly brand: unique symbol}>()(
	'PresenceError',
	{message: Schema.String}
) {}

// The room names each cursor; every page sees it, so it grants nothing.
export type VisitorId = typeof VisitorId.Type
export const VisitorId = pipe(Schema.NonEmptyString.check(Schema.isMaxLength(32)), Schema.brand('PortfolioVisitorId'))

// A visitor's cursor keeps one colour of the palette. Nothing is blue.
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
export const Color = Schema.Literals([...PREFERRED, ...Array.map(extraColors, Struct.get('hex'))])

// The page a tab shows: the public profile, where cursors are drawn, or the printable CV, which joins without one.
export type Page = typeof Page.Type
export const Page = Schema.Literals(['profile', 'cv'])

// Anyone can send a cursor, and every page draws and resends it: positions stay on the viewport and labels stay short.
export class Visitor extends Schema.Class<Visitor, {readonly brand: unique symbol}>('portfolio/Visitor')({
	color: Color,
	github: Schema.Boolean,
	id: VisitorId,
	name: Schema.NonEmptyString.check(Schema.isMaxLength(39)),
	// Whether one of the visitor's tabs shows the CV, and whether one shows the profile, where their cursor is drawn.
	onCv: Schema.Boolean,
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
	// Moves under a quarter of a percent of the viewport are neither sent nor drawn.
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

// What a visit reads: a section of the profile, or the printable CV as a whole.
export type ReadPart = typeof ReadPart.Type
export const ReadPart = Schema.Literals([...SectionName.literals, 'cv'])

// What a visit says of itself while it lasts, and nothing more: where it came from, a phone or a computer, seconds read per section or on the CV, and whether it printed. Held in memory for the visit only.
export class VisitReport extends Schema.Class<VisitReport, {readonly brand: unique symbol}>('portfolio/VisitReport')({
	device: Schema.Literals(['phone', 'computer']),
	printed: Schema.Boolean,
	referrer: Schema.OptionFromOptionalKey(ReferrerSite),
	sections: Schema.Record(ReadPart, Schema.Finite.check(Schema.isBetween({maximum: 86_400, minimum: 0})))
}) {
	// Tabs of one visit add up: the longest read of each section, and whichever printed.
	static merge(previous: Option.Option<VisitReport>, next: VisitReport) {
		return Option.match(previous, {
			onNone: () => next,
			onSome: before =>
				VisitReport.make({
					device: next.device,
					printed: before.printed || next.printed,
					referrer: Option.orElse(before.referrer, () => next.referrer),
					sections: Record.union(before.sections, next.sections, Number.max)
				})
		})
	}
}

// Someone looking now, as the owner's iPhone lists them: their public name and the pages they have open. No position, no report.
export class Looker extends Schema.Class<Looker, {readonly brand: unique symbol}>('portfolio/Looker')(
	Struct.pick(Visitor.fields, ['github', 'id', 'name', 'onCv', 'onProfile'])
) {}

// Everyone looking now, the owner never among them. Live only: nothing of it is stored.
export class Looking extends Schema.Class<Looking, {readonly brand: unique symbol}>('portfolio/Looking')({
	visitors: Schema.Array(Looker)
}) {}

// The socket owns its cursor. Only the server names it. Only the owner, Gateway's admin, watches who is looking.
export const PresenceRpcs = RpcGroup.make(
	Rpc.make('presence.join', {error: PresenceError, payload: JoinVisitor, stream: true, success: Scene}).middleware(
		RpcPublic
	),
	Rpc.make('presence.move', {error: PresenceError, payload: MoveVisitor}).middleware(RpcPublic),
	Rpc.make('presence.report', {error: PresenceError, payload: VisitReport}).middleware(RpcPublic),
	Rpc.make('presence.watch', {error: AuthError, stream: true, success: Looking})
		.middleware(RpcAdmin)
		.middleware(RpcMember)
)
