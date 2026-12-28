// The hook under the right thumb: what it would take is marked where it is, and the cut under the thumb points there.
import {Function, MutableRef, Option, pipe} from 'effect'

import type {Aim, Aimed} from './aim.ts'
import {CUTS, Mark} from './cuts.ts'
import type {Cut} from './cuts.ts'
import type {Edges} from './glass.ts'
import type {Lens} from './lens.ts'
import type {Dot} from './strokes.ts'

import type {Fighter} from '#rules/fighter.ts'
import {smaller} from '#rules/math.ts'
import type {Hold} from '#rules/roofs.ts'
import {Vec} from '#rules/vector.ts'

// Of the cut on a chest.
const SLANT = 0.66
// Metres the place may slip along an edge in one picture and still be the same cut.
const SAME = 1.5
// Points round the cut in which a thumb takes it.
const TOUCH = 42
// Metres to each side of a place along its edge, to see which way that lies.
const BESIDE = 0.4

type Sign = {
	readonly at: Vec
	readonly below: boolean
	readonly key: number
	readonly side: number
	// Turned over, so that it is struck from left to right.
	readonly turn: number
	readonly who: number
}

// A place a little along the edge from where it bites.
function besideOf(hold: Hold, by: number) {
	return new Vec(hold.at.x - hold.out.z * by, hold.at.y, hold.at.z + hold.out.x * by)
}

export class Grab {
	held = false
	readonly marks = {thumb: new Mark(), what: new Mark()}
	private aimed = Option.none<Aimed>()
	private flying = false
	private readonly edges: () => Edges
	private readonly keys = MutableRef.make(0)
	private sign = Option.none<Sign>()

	constructor(edges: () => Edges) {
		this.edges = edges
	}

	// Above the place where the fighting thumb rests.
	get place() {
		const edges = this.edges()
		return {x: edges.wide - edges.right - 58, y: edges.high - smaller(340, 0.46 * edges.high) - 40}
	}

	takes(at: Dot) {
		return (Option.isSome(this.aimed) || this.flying) && Math.hypot(at.x - this.place.x, at.y - this.place.y) <= TOUCH
	}

	// What is marked is what is taken.
	press() {
		this.held = true
		return Option.map(this.aimed, aimed => aimed.hold)
	}

	leave() {
		this.held = false
	}

	see(me: Fighter, aim: Aim, from: Parameters<Aim['look']>[0]) {
		this.flying = me.hook.flying
		this.aimed = aim.look(from)
	}

	write(me: Fighter, lens: Lens, options: {readonly at: number; readonly quiet: boolean; readonly still: boolean}) {
		const what = pipe(
			this.aimed,
			Option.filter(() => !me.act.hauls),
			Option.flatMap(aimed => Option.map(lens.sees(aimed.sign), at => this.cutOn(aimed, at, lens)))
		)
		if (Option.isNone(what)) this.sign = Option.none()
		this.marks.what.put(what, options.at, options)
		const to = me.act.hauls ? lens.sees(me.hook.at) : Option.map(what, cut => cut.at)
		this.marks.thumb.put(
			pipe(
				to,
				Option.filter(() => !options.quiet),
				Option.map(at => ({
					angle: Math.atan2(at.y - this.place.y, at.x - this.place.x),
					at: this.place,
					key: 0,
					open: this.held,
					shape: CUTS.thumb
				}))
			),
			options.at,
			options
		)
	}

	// Along the edge he would come up over, upright on its wall where the edge is above the picture, slanted on a chest.
	private cutOn(aimed: Aimed, at: Dot, lens: Lens) {
		const isFoe = aimed.hold.who >= 0
		const slope = Option.zipWith(
			lens.sees(besideOf(aimed.hold, BESIDE)),
			lens.sees(besideOf(aimed.hold, -BESIDE)),
			(from, to) => Math.atan2(to.y - from.y, to.x - from.x)
		)
		const upright = aimed.below ? -Math.PI / 2 : Option.getOrElse(slope, Function.constant(0))
		const angle = isFoe ? SLANT : upright
		const sign = Option.getOrElse(this.stays(aimed), () => ({
			at: aimed.hold.at,
			below: aimed.below,
			key: MutableRef.incrementAndGet(this.keys),
			side: aimed.hold.side,
			turn: !isFoe && !aimed.below && Math.cos(angle) < 0 ? Math.PI : 0,
			who: aimed.hold.who
		}))
		this.sign = Option.some({...sign, at: aimed.hold.at})
		return {angle: angle + sign.turn, at, key: sign.key, open: false, shape: isFoe ? CUTS.foe : CUTS.roof} satisfies Cut
	}

	private stays(aimed: Aimed) {
		return Option.filter(
			this.sign,
			sign =>
				sign.who === aimed.hold.who &&
				(sign.who >= 0 ||
					(sign.below === aimed.below && sign.side === aimed.hold.side && sign.at.distance(aimed.hold.at) < SAME))
		)
	}
}
