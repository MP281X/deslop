// The skeleton of a serpent, its ribs along the best line to its own head. Ride through it: every rib breaks, makes you faster and opens its mouth wider. Anybody on the grass at its nose, a friend ahead or you, makes it gape: then fewer are enough.
import {Array, Function, MutableHashSet, Number, Option, Predicate, pipe} from 'effect'

import {Beast, SPARED, goes} from './beast.ts'
import type {Kind, Mood} from './beast.ts'
import {isDown} from './giant.ts'
import type {Around, Body, GiantKind, Met, Tune} from './giant.ts'

import {Rider} from '#game/rider.ts'
import type {Spot} from '#game/rider.ts'
import type {Ground, Stand} from '#land/ground.ts'
import {colours} from '#rig/colours.ts'
import {add, back, clamp, frame, hash, normal, put, scaled, smooth, sub, times} from '#rig/space.ts'
import type {Frame, Vector} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'
import {thumb} from '#steering/drive.ts'

const CLAY = 25.5
// Metres before its head: its first rib, and its last.
const FIRST = 148
const LAST = 18
// How near you break one.
const NEAR = 7.5
// How much faster it makes you.
const FASTER = 1.1
// So many broken ribs, by whoever, and its mouth is wide enough.
const OPEN = 7
// As many ribs is somebody worth who rides on the grass at its nose.
const BAIT = 3
// And so many metres before it that is.
const NOSE = 55
// The land before a giant is the same everywhere, so these fit it.
const TUNES: readonly Tune[] = [
	// One long dive, up and away.
	[[150, 94]],
	// Over the ramp and down again.
	[
		[150, 94],
		[44, 14]
	],
	// Off the top of the tall hill, and late down.
	[
		[110, 94],
		[44, 14]
	],
	// Pressed flat over the ramp.
	[
		[150, 94],
		[62, 42]
	]
]

export const RIBS = 14
export const SERPENT = {heart: RIBS + 2, jaw: Number.increment(RIBS), rib: 0, skull: RIBS} as const
const BONES = Array.range(0, Number.decrement(RIBS))

const GAP = (FIRST - LAST) / RIBS / CLAY
export const SERPENT_REST: readonly Frame[] = [
	...Array.makeBy(RIBS, rib => put([0, 0.3, (RIBS - rib) * GAP])),
	put([0, 0.3, 0]),
	put([0, 0.2, -0.05]),
	put([0, 0.3, 0.02])
]

const PAINT = colours(
	// oxlint-disable-next-line @deslop/lint/no-blue -- feathers in a painting, not a colour of the interface
	'#2f8f83 #1d5560 #d8c9a2 #e9b04a #efe6d4 #ff4326 #17141f #ffd98a #ff7a3c #5cc0a0 #b59f78 #123b48 #f7efe0 #c46f3a #7f6f5a #8fd0c0'
)

const BODY: Body = {
	colours: () => PAINT,
	figure: 'serpent',
	fling: (from, loose) => {
		const [x, y] = from
		if (loose.part > 0) {
			const around = Math.atan2(x, y - 0.3)
			return {
				by: [
					loose.vs * 0.72 + loose.chance(1) * 5,
					Math.sin(around) * 26 + loose.chance(2) * 4,
					8 + Math.cos(around) * 20
				],
				drag: 0,
				falls: 30,
				spin: [loose.chance(4) * 5, loose.chance(5) * 5, -Math.sin(around) * 7],
				wait: 0
			}
		}
		const side = x < 0 ? -1 : 1
		return {
			by: [
				loose.vs * 0.55 + loose.chance(1) * 8,
				side * (24 + loose.chance(2) * 14),
				14 + (y - 0.3) * 50 + loose.chance(3) * 10
			],
			drag: 0,
			falls: 30,
			spin: [loose.chance(4) * 4, side * 4, -side * 4],
			wait: 0
		}
	},

	haze: 0.5,
	pieces: 'rubble',
	rest: Array.map(SERPENT_REST, back),
	shape: 'whole',
	size: CLAY,
	whole: [SERPENT.skull]
}

// How high the line is there.
function highAt(way: readonly Spot[], s: number, otherwise: number) {
	return pipe(
		way,
		Array.findFirst(spot => spot.s >= s),
		Option.match({onNone: () => otherwise, onSome: spot => spot.y})
	)
}

// It winds, and every rib a little later than the one before it.
function wave(time: number, rib: number) {
	return Math.sin(time * 2.4 - rib * 0.62)
}

class Serpent extends Beast {
	override readonly bones = BONES
	override readonly tune: Tune
	// Nobody lifts you off its ribs.
	override readonly low = FIRST + 22
	protected override readonly dark = 0
	override front = 9
	private readonly ribs: readonly Spot[]
	// Its mouth: 0 shut, 1 wide enough.
	private mouth = 0
	private bait = 0
	private isBaited = false

	constructor(n: number, stand: Stand, options: Kind) {
		super(n, stand, options)
		this.tune = TUNES[Math.floor(hash(n * 5 + 1.3) * TUNES.length)] ?? []
		const way = this.line(options.land)
		this.ribs = Array.map(BONES, rib => {
			const s = this.s - FIRST + (rib / RIBS) * (FIRST - LAST)
			const ends = smooth(0, 4, rib) * smooth(RIBS, RIBS - 4, rib)
			return {s, x: this.x + Math.sin(rib * 0.55 + n) * 3.2 * ends, y: highAt(way, s, this.y + 4)}
		})
		this.heart = Number.max(4, highAt(way, this.s - this.front, this.y + 4) - this.y)
	}

	// The line its tune gives on this land, ridden once in the head as most people come over the tall hill, whatever the sliders say: the ribs hang where they are.
	private line(land: Ground) {
		const from = this.s - 152
		const rider = new Rider(from, this.x, land.height(this.x, from) + 7)
		const drive = thumb.drive(rider, land)
		rider.hurl(54, 11)
		rider.sure = true
		return Array.unfold(from, () => {
			rider.hold = isDown(this.tune, this.s - rider.s)
			drive.step(1 / 60)
			return rider.s < this.s + 4
				? Option.some([{s: rider.s, x: this.x, y: Number.increment(rider.y)}, rider.s])
				: Option.none()
		})
	}

	protected sway() {
		this.mouth = clamp((MutableHashSet.size(this.lost) + this.bait * BAIT) / OPEN, 0, 1)
	}

	override move(dt: number, around: Around) {
		this.isBaited = false
		for (const rider of around.all) this.isBaited ||= !rider.air && this.s - rider.s < NOSE && this.s - rider.s > -15
		this.bait = clamp(this.bait + (this.isBaited ? dt / 0.4 : -dt), 0, 1)
		super.move(dt, around)
	}

	// The part this rider is at, 0 for none.
	private rib(rider: Rider) {
		return pipe(
			this.ribs,
			Array.findFirstIndex(
				(rib, n) =>
					Math.abs(rib.s - rider.s) < 2.5 &&
					Math.hypot(rib.x - rider.x, Number.decrement(rib.y - rider.y)) < NEAR &&
					!MutableHashSet.has(this.lost, Number.increment(n))
			),
			Option.match({onNone: Function.constant(0), onSome: Number.increment})
		)
	}

	override answer(rider: Rider, met: Met) {
		if (Predicate.isNumber(met)) {
			rider.hasten(FASTER)
			rider.light()
		} else {
			super.answer(rider, met)
		}
	}

	// Close to its ribs it leads you from one to the next.
	private lead(rider: Rider, dt: number) {
		pipe(
			this.ribs,
			Array.findFirst(rib => rib.s > rider.s + 2),
			Option.filter(rib => rider.air && rider.sure && Math.abs(rib.y - rider.y) < 14),
			Option.map(rib => {
				const left = Number.max(0.1, (rib.s - rider.s) / Number.max(rider.vs, 20))
				rider.nudge(
					0,
					clamp((rib.x - rider.x) / left - rider.vx, -20, 20) * 3 * dt,
					clamp((rib.y - rider.y) / left + 16 * left - rider.vy, -20, 20) * 3 * dt
				)
			})
		)
	}

	protected touch(rider: Rider, dt: number) {
		const ahead = this.ahead(rider)
		if (!Number.between(ahead, {maximum: FIRST, minimum: -5.2})) return 'misses'
		const part = this.rib(rider)
		if (part > 0) return part satisfies Met
		this.lead(rider, dt)
		if (ahead > 58) return 'misses'
		if (this.isAt(rider, 7.4)) return this.mouth < 1 && rider.hurt > SPARED ? 'bounces' : goes(rider)
		if (rider.sure && this.draws(rider)) this.pull(rider, dt * (0.4 + this.mouth))
		return 'misses'
	}

	protected override draws(rider: Rider) {
		return rider.air && Number.between(this.ahead(rider), {maximum: 58, minimum: 0}) && Math.abs(this.above(rider)) < 20
	}

	// Whoever comes flying high above its ribs dives down to them first.
	override thumb(rider: Rider) {
		const isOver =
			rider.air &&
			pipe(
				this.ribs,
				Array.findFirst(rib => rib.s > rider.s + rider.vs * 0.3),
				Option.exists(rib => rider.y > rib.y + 14)
			)
		return Option.map(super.thumb(rider), isPressed => isPressed || isOver)
	}

	override target(rider: Rider, home: number) {
		return pipe(
			this.ribs,
			Array.findFirst(rib => rib.s > rider.s + 6),
			Option.filter(() => this.s - rider.s < 165),
			Option.match({onNone: () => super.target(rider, home), onSome: rib => rib.x})
		)
	}

	protected stand(mood: Mood) {
		const heart = this.heartInside()
		const places = Array.map(this.ribs, rib => this.inside(rib.s, rib.x, rib.y))
		const snap = Math.exp(Number.min(0, this.missed - mood.time) * 5)
		// Never quite shut, so one sees from far what is in it.
		const open = 0.05 + (0.25 + 0.25 * this.mouth) * (1 - snap) + 0.03 * Math.sin(mood.time * 3)
		const head = put(
			[heart[0], heart[1] + wave(mood.time, RIBS) * 0.02, heart[2] - 0.02],
			mood.yaw * 0.5 + Math.sin(mood.time * 1.1) * 0.07 + mood.laugh * 0.1,
			0,
			Math.sin(mood.time * 0.9) * 0.06
		)
		return [
			...Array.map(places, (place, rib) => {
				const from = places[Number.max(0, Number.decrement(rib))] ?? place
				const to = places[Number.increment(rib)] ?? add(heart, [0, 0, 0.05])
				const along = normal(sub(from, to))
				const up: Vector = add([0, 1, 0], along, -along[1])
				const isLost = MutableHashSet.has(this.lost, Number.increment(rib))
				return scaled(
					frame(add(place, [wave(mood.time, rib) * 0.022, wave(mood.time, rib - 2.26) * 0.014, 0]), up, [
						along[2],
						0,
						-along[0]
					]),
					isLost ? 0 : 1 + 0.025 * wave(mood.time, rib)
				)
			}),
			times(head, put([0, 0.02, -0.1], 0, -open * 0.7)),
			times(head, put([0, -0.1, -0.15], 0, open)),
			scaled(times(head, put([0, 0, 0.02])), mood.beat)
		]
	}
}

export const serpent: GiantKind = {
	body: BODY,
	giant: (n, stand, land) => new Serpent(n, stand, {body: BODY, isHigh: false, land}),
	id: VariantId.make('serpent'),
	isHigh: false,
	name: 'Serpent'
}
