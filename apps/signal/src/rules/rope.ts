// Hanging on the hook. The rope only ever holds him back: his weight and what he brought along do the rest, and he keeps
// what he has when it lets him go.
import {Array, Number, Option, pipe} from 'effect'

import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import type {Handling} from './handling.ts'
import type {Land} from './land.ts'
import {clamp, f64, larger, lerp, smaller, smooth, wrap} from './math.ts'
import type {Flat} from './math.ts'
import {ROPE, shoulderOf} from './passage.ts'
import type {Passage} from './passage.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {DT} from './wire.ts'

// What is kept of each step: where he was, how he went and how the ground lay under him, or what he could step over then
// would be a wall now.
const EACH = 10
// Steps that can be taken back.
export const BACK = 32
// So many steps lie between two looks at the floor before him.
const LOOKS = 4

// A hold so high over the floor on the way to it, and so far off, lies too low to swing under. So does one that is near or
// right over him where he stands: there is no fall in it to swing with.
export function isLow(land: Land, me: Fighter, at: Vec) {
	const tows: Handling['rope']['tows'] = me.feel.rope.tows
	const place: Vec = me.place
	const x = at.x - place.x
	const z = at.z - place.z
	const far = exactHypot(x, at.y - place.y - me.alt - 1.45, z)
	const low = Array.reduce([0.5, 0.85], place.y, (top, share) => {
		const floor = land.floor(place.x + x * share, place.z + z * share, at.y)
		return floor < Infinity ? larger(top, floor) : top
	})
	if (at.y - low < larger(tows.under, far * tows.flat)) return true
	return me.alt <= 0 && (far < tows.short || at.y - place.y > far * tows.steep)
}

export class Rope {
	// What it holds on to.
	private readonly at: Vec
	private readonly fighter: Fighter
	private readonly land: Land
	private readonly passage: Passage
	// Round somebody, not under something.
	round = false
	// Metres from his chest to the hold.
	length = 0
	// Seconds he has hung, and skidded over the ground with it.
	hung = 0
	skid = 0
	// Steps he has hung, and how many of them he could have let go in.
	steps = 0
	spare = 0
	// The highest floor he comes to next, and how fast he hauls now.
	private low = 0
	private reels = 0
	// What it holds lies low: it draws him along and does not swing him.
	tows = false
	// The thumb is off it already.
	lets = false
	// Steps since it set him down on his feet by itself, as far as they can be taken back.
	down = BACK
	// Seconds for which what a rope gave him still counts on the ground.
	fresh = 0
	// He goes up over the edge it held, to a place behind it.
	tops = false
	// His boots have met a wall since he threw it: 1 then, else 0.
	private trod = 0
	readonly ledged = new Vec()
	readonly past = new Float64Array(BACK * EACH)
	// Where his stick pointed in each of the last steps, on the rope and off it, and how many those were.
	private readonly wants = new Float64Array(BACK * 2)
	private beats = 0
	private readonly line = new Vec()
	private readonly stick = new Vec()
	private readonly spot = new Vec()

	constructor(fighter: Fighter, options: {readonly at: Vec; readonly land: Land; readonly passage: Passage}) {
		this.fighter = fighter
		this.land = options.land
		this.at = options.at
		this.passage = options.passage
	}

	private get feel() {
		return this.fighter.feel.rope
	}

	private get flat() {
		return exactHypot(this.fighter.velocity.x, this.fighter.velocity.z)
	}

	private get fast() {
		return exactHypot(this.flat, this.fighter.vy)
	}

	private get high() {
		return this.fighter.place.y + this.fighter.alt
	}

	private chest(out: Vec) {
		shoulderOf(this.fighter.place, out).y += this.fighter.alt
		return out
	}

	// How far he is from what it would hold on to.
	get far() {
		return this.chest(this.spot).distance(this.at)
	}

	// Whatever he did is over, all the speed he had is his.
	bites(options: {readonly round: boolean}) {
		const fighter: Fighter = this.fighter
		this.length = this.far
		this.round = options.round
		this.tops = false
		this.trod = 0
		this.hung = 0
		this.skid = 0
		// It runs in as fast as he comes already.
		const way = this.line.difference(this.at, this.chest(this.spot)).scale(1 / larger(this.length, 0.01))
		this.reels = larger(0, way.x * fighter.velocity.x + way.y * fighter.vy + way.z * fighter.velocity.z)
		this.steps = 0
		this.spare = 0
		this.down = BACK
		this.low = fighter.place.y
		this.tows = !this.round && this.draws()
		if (fighter.alt <= 0) {
			fighter.leave(larger(this.tows ? this.feel.tows.hops : this.feel.hops, fighter.vy))
			fighter.tell('jump', fighter.place, 1)
		}
		fighter.start('swing')
		fighter.gain.put(0, 0, 0)
		fighter.slow = this.feel.jolts
		if (this.round) this.slings()
		this.notes()
	}

	// What lies low, or has no room under it to swing, draws him along or up to it.
	private draws() {
		const fighter: Fighter = this.fighter
		if (isLow(this.land, fighter, this.at)) return true
		const way = pipe(
			[fighter.want, fighter.velocity],
			Array.findFirst(one => exactHypot(one.x, one.z) > 0.5),
			Option.getOrElse(() => this.line)
		)
		const long = larger(0.01, exactHypot(way.x, way.z))
		this.passage.around(fighter.place, ROPE.hold)
		return !this.passage.swings(this.chest(this.spot), this.at, {
			floor: fighter.place.y,
			x: way.x / long,
			z: way.z / long
		})
	}

	// Round somebody: never at him, past him on the side he already goes to or the stick asks for.
	private slings() {
		const v: Vec = this.fighter.velocity
		const way = this.line.difference(this.at, this.chest(this.spot))
		const flat = larger(0.01, exactHypot(way.x, way.z))
		const x = way.x / flat
		const z = way.z / flat
		const wish: Vec = this.fighter.want
		const side = (wish.x + v.x * 0.2) * -z + (wish.z + v.z * 0.2) * x < 0 ? -1 : 1
		const speed = larger(this.feel.slings, this.flat)
		v.x = (-z * side * 0.94 + x * 0.34) * speed
		v.z = (x * side * 0.94 + z * 0.34) * speed
	}

	// Under his soles there is ground: he skids over it and does not stand. What he fell with carries him on along it.
	skims(high = 0.001) {
		const v: Vec = this.fighter.velocity
		const fell = exactHypot(this.flat, smaller(0, this.fighter.vy))
		v.scale(smaller(fell / larger(this.flat, 0.01), this.feel.turns))
		this.fighter.alt = high
		this.fighter.vy = larger(0, this.fighter.vy)
		this.skid += DT
	}

	// One step on it. His weight does most of it; the rest is his own: how he leans, kicks and hauls on the rope.
	sway(dt: number) {
		const fighter: Fighter = this.fighter
		const v: Vec = fighter.velocity
		this.hung += dt
		this.steps += 1
		if (this.ripe) this.spare += 1
		fighter.vy -= fighter.feel.fall.gravity * dt
		if (this.steps % LOOKS === 1) this.looks()
		this.leans(dt)
		const way = this.line.difference(this.at, this.chest(this.spot))
		const far = larger(0.01, way.length())
		way.scale(1 / far)
		this.kicks(way, dt)
		this.winds(far, dt)
		this.tautens(way, far, dt)
		const keeps = 1 - this.feel.air * this.fast * dt
		v.scale(keeps)
		fighter.vy *= keeps
		const skids: number = this.skid
		const flat: number = this.flat
		fighter.sail(dt)
		this.treads(flat)
		if (this.skid === skids && fighter.alt > 0.25) this.skid = 0
		this.notes()
	}

	// The highest floor he comes to in a moment: the rope has to be short enough by then.
	private looks() {
		const v: Vec = this.fighter.velocity
		const place: Vec = this.fighter.place
		this.low = Array.reduce([0, 0.35, 0.7, 1], this.land.water(place.x, place.z), (top, share) => {
			const x = place.x + v.x * this.feel.sees * share
			const z = place.z + v.z * this.feel.sees * share
			const floor = this.land.floor(x, z, this.high + 0.3)
			return larger(top, floor < Infinity ? floor : this.land.ground(x, z))
		})
		this.low = larger(this.low, this.fighter.place.y)
	}

	// Radians from the way he goes to where the stick points, nothing without one.
	private get turns() {
		const want: Vec = this.fighter.want
		const v: Vec = this.fighter.velocity
		if (exactHypot(want.x, want.z) < 0.5) return 0
		return wrap(exactAtan2(want.x, want.z) - exactAtan2(v.x, v.z))
	}

	// He leans into a turn. That changes where he goes and never how fast; against his way the stick turns nothing.
	private leans(dt: number) {
		if (this.round || this.flat < 3 || Math.abs(this.turns) > 2.3) return
		const v: Vec = this.fighter.velocity
		const hangs = clamp((this.at.y - this.high - 1.45) / larger(this.length, 1))
		const most = lerp(this.feel.leans.high, this.feel.leans.low, smooth(hangs, 0.4, 0.95))
		const by = clamp(this.turns * this.feel.leans.eases, -most, most) * dt
		const s = exactSin(by)
		const c = exactCos(by)
		v.put(v.x * c + v.z * s, v.y, v.z * c - v.x * s)
	}

	// His legs swing him the way of the stick, never along the rope.
	private kicks(way: Vec, dt: number) {
		const want: Vec = this.fighter.want
		const wish = exactHypot(want.x, want.z)
		if (wish < 0.5) return
		const v: Vec = this.fighter.velocity
		const to = this.stick.put(want.x / wish, 0, want.z / wish)
		const most = this.round ? this.feel.slings : this.feel.kicksBelow
		if (v.x * to.x + v.z * to.z > most) return
		to.add(way, -to.dot(way))
		const by = (this.round ? this.feel.kicksRound : this.feel.kicks) * dt
		v.x += to.x * by
		v.z += to.z * by
		this.fighter.vy += to.y * by
	}

	// He hauls it in: fast until his boots will clear the ground or while it draws him along, then slowly, and hanging
	// still he climbs it.
	private winds(far: number, dt: number) {
		const least = this.shortest
		const clear = this.round ? far * 0.86 : this.at.y - this.low - 1.45 - this.feel.clears
		const goal = this.tows ? least : larger(least, clear)
		if (this.length > goal) {
			this.reels = smaller(this.tows ? this.feel.tows.fast : this.feel.takes, this.reels + this.feel.hauls * dt)
			this.length = larger(goal, this.length - this.reels * dt)
			return
		}
		this.reels = 0
		if (this.round || far < this.length) return
		const still = this.hung > 0.5 && this.fast < this.feel.climbsBelow
		this.length = smaller(this.length, larger(least, this.length - (still ? this.feel.climbs : this.feel.winds) * dt))
	}

	private get shortest() {
		if (this.tows) return this.feel.tows.ends
		return this.round ? this.feel.shortRound : this.feel.short
	}

	// What would take him further off than it is long is turned along the swing: that costs him nothing and gives him
	// nothing. Only what his arm hauls in makes him faster, and it is only so strong: the rest of the rope slips through it.
	private tautens(way: Vec, far: number, dt: number) {
		if (far <= this.length) return
		this.length = larger(this.length, far - this.feel.slips)
		const v: Vec = this.fighter.velocity
		const comes = v.x * way.x + this.fighter.vy * way.y + v.z * way.z
		const asks = smaller((far - this.length) * 18, larger(this.reels, this.feel.winds)) - comes
		if (asks <= 0) return
		const pull = this.straight(this.stick.set(way))
		const most = lerp(this.feel.bites, this.feel.bears, smooth(this.hung, 0, 0.14)) * dt
		const by = smaller(asks / larger(pull.dot(way), 0.3), most)
		const was = this.fast
		v.x += pull.x * by
		v.z += pull.z * by
		this.fighter.vy += pull.y * by
		const now = larger(this.fast, 0.01)
		const keeps =
			clamp(was / now, 1, this.feel.turns) *
			smaller(1, Math.sqrt(was * was + 2 * (this.tows ? this.feel.tows.arm : this.feel.arm) * dt) / now)
		v.scale(keeps)
		this.fighter.vy *= keeps
	}

	// The way it pulls without most of what is across his own.
	private straight(way: Vec) {
		const v: Vec = this.fighter.velocity
		const flat = this.flat
		if (this.round || flat < 3) return way
		const x = v.z / flat
		const z = -v.x / flat
		const aside = way.x * x + way.z * z
		const turns = smooth(this.turns * (aside < 0 ? -1 : 1), 0.3, 1)
		return way.add(this.spot.put(x, 0, z), -aside * this.feel.straight * smooth(flat, 3, 8) * (1 - turns))
	}

	// His boots against a wall he is flung at: half of what it takes of his speed takes him up it. Once for every throw,
	// and only from a blow: what rope and stick press him against it with gives him nothing.
	treads(flat: number) {
		if (this.round || this.trod > 0 || this.flat > flat - this.feel.bears * DT) return
		this.trod = 1
		const up = larger(0, this.fighter.vy)
		const lost = flat * flat - this.flat * this.flat
		this.fighter.vy = larger(this.fighter.vy, Math.sqrt(up * up + lost * this.feel.treads))
	}

	// It has drawn him over the ground until he could as well stand.
	get grounded() {
		return this.skid > this.feel.skids && this.fighter.vy <= 0 && (this.round || this.flat < (this.tows ? 3 : 6))
	}

	// He is where it drew him or comes no nearer, has skidded past under it or begins to circle: it lets go of him with all
	// he has.
	get arrives() {
		if (this.round || !this.ripe) return false
		const v: Vec = this.fighter.velocity
		const x = this.at.x - this.fighter.place.x
		const z = this.at.z - this.fighter.place.z
		const nears = x * v.x + z * v.z
		if (this.tows) return this.drawn({far: exactHypot(x, z), nears})
		const circles = this.flat > this.feel.circles && Number.between(Math.abs(this.turns), {maximum: 2.2, minimum: 1.3})
		return nears < 0 && (this.skid > this.feel.skids || circles)
	}

	private drawn(how: {readonly far: number; readonly nears: number}) {
		const up = larger(0, this.at.y - this.high - 1.9)
		const far = exactHypot(how.far, up)
		if (far < this.feel.tows.near && up < 1) return true
		const comes = how.nears + up * this.fighter.vy
		return this.hung > this.feel.tows.turns && (this.fast < 3 || comes < 0.4 * far * this.fast)
	}

	// He has come up to an edge the stick points over: drawn to it, or at the end of his climb.
	get crests() {
		if (this.round || this.over <= 0) return false
		if (this.tows ? !this.arrives : this.fast >= this.feel.climbsBelow || this.length >= this.feel.short + 0.05) {
			return false
		}
		return this.ledge(this.onward)
	}

	// Where the stick points; without one a rope that draws him takes him on over what it holds.
	get onward() {
		const want: Vec = this.fighter.want
		if (!this.tows || exactHypot(want.x, want.z) > 0.3) return want
		const x = this.at.x - this.fighter.place.x
		const z = this.at.z - this.fighter.place.z
		const far = larger(0.01, exactHypot(x, z))
		return {x: x / far, z: z / far}
	}

	private get over() {
		return this.at.y + this.feel.tops.over - this.high
	}

	// Long enough on it to have felt it.
	get ripe() {
		return this.hung >= this.feel.least
	}

	// Remembers this step.
	private notes() {
		const fighter: Fighter = this.fighter
		const place: Vec = fighter.place
		const v: Vec = fighter.velocity
		const rail: Vec = fighter.ground.rail
		this.past.set(
			[place.x, place.y + fighter.alt, place.z, v.x, fighter.vy, v.z, rail.x, rail.z, fighter.ground.ride, this.trod],
			(this.steps % BACK) * EACH
		)
	}

	hears() {
		const want: Vec = this.fighter.want
		this.wants.set([want.x, want.z], (this.beats % BACK) * 2)
		this.beats += 1
	}

	// He wants again what he wanted so many steps ago; without the stick he goes on the way he goes.
	wanted(ago: number) {
		const at = ((this.beats - ago) % BACK) * 2
		const want: Vec = this.fighter.want
		want.put(f64(this.wants, at), 0, f64(this.wants, Number.increment(at)))
		if (want.x === 0 && want.z === 0) want.set(this.fighter.velocity)
	}

	// So many steps back, but not to before it was ripe. Returns how many he has to go again, with those since it set him
	// down.
	rewind(late: number) {
		const since = this.down < BACK ? this.down : 0
		const by = clamp(late - since, 0, smaller(Number.decrement(this.spare), Number.decrement(BACK)))
		if (by === 0) return 0
		const at = ((this.steps - by) % BACK) * EACH
		const fighter: Fighter = this.fighter
		fighter.ground.hang(this.spot.put(f64(this.past, at), f64(this.past, Number.increment(at)), f64(this.past, at + 2)))
		fighter.velocity.put(f64(this.past, at + 3), 0, f64(this.past, at + 5))
		fighter.vy = f64(this.past, at + 4)
		fighter.ground.rail.put(f64(this.past, at + 6), 0, f64(this.past, at + 7))
		fighter.ground.ride = f64(this.past, at + 8)
		this.trod = f64(this.past, at + 9)
		// Nor has he gone up over the edge yet.
		this.tops = false
		fighter.contact.leaves()
		this.down = BACK
		return by + since
	}

	// Free, with all he has and nothing more.
	loose(up = 0) {
		const fighter: Fighter = this.fighter
		const rises: number = fighter.vy
		const fast: number = this.fast
		fighter.leave(up > 0 ? larger(up, rises + this.feel.jumps) : rises)
		fighter.contact.trust(fighter.place)
		fighter.kicked.put(0, 0, 0)
		fighter.gain.put(0, 0, 0)
		fighter.start('leap', {from: 'swing', t: 0.05})
		fighter.tell('letgo', fighter.rig.arms[0].hand.at, 0.8 + 0.8 * smooth(fast, 9, 20))
	}

	// Off it with a jump. Under an eave the last tug takes him up where the stick points; away from a wall he kicks off it.
	leaps(stick: Flat) {
		const fighter: Fighter = this.fighter
		const wall = Array.findFirst(fighter.contact.touches, one => one.x * stick.x + one.z * stick.z > 0.2)
		const over = this.over
		this.tops = !this.round && over > 0 && over < this.feel.tops.high && this.ledge(stick)
		if (this.tops) this.ledged.set(this.spot)
		const more = this.tops ? larger(0, this.ledged.y - this.at.y) : 0
		const up = Math.sqrt(2 * fighter.feel.fall.gravity * larger(0, over + more))
		if (this.tops && this.flat > this.feel.tops.vaults && this.vaults(up)) return
		this.loose(this.tops ? larger(this.feel.jumpsLeast, up) : this.feel.jumpsLeast)
		Option.map(wall, one => {
			const by = fighter.feel.jump.kicks - fighter.velocity.x * one.x - fighter.velocity.z * one.z
			fighter.velocity.x += one.x * by
			fighter.velocity.z += one.z * by
		})
		fighter.tell('jump', fighter.place, 1)
	}

	// His boots are on the sea.
	get skips() {
		const place: Vec = this.fighter.place
		return this.skid > 0 && this.land.water(place.x, place.z) > place.y + 0.08
	}

	// Where it drew him he springs off: his boots turn some of how fast he goes upward.
	springs() {
		const more = Math.sqrt(larger(0, this.fast ** 2 - this.feel.tops.fast ** 2))
		if (this.flat <= this.feel.tops.vaults || !this.vaults(smaller(this.feel.jumpsLeast, more))) this.loose()
	}

	// Fast at an edge he goes over it in one: what takes him up is taken from how fast he goes. Too slow for that he does not.
	private vaults(up: number) {
		const v: Vec = this.fighter.velocity
		const rises = larger(up, this.fighter.vy)
		const left = this.fast ** 2 - rises * rises
		if (left < this.feel.tops.fast ** 2 - 0.01) return false
		v.scale(Math.sqrt(left) / this.flat)
		this.tops = false
		this.loose()
		this.fighter.vy = rises
		return true
	}

	// Somewhere to stand just behind what it holds, with open sky over him on the way.
	private ledge(stick: Flat) {
		const long = exactHypot(stick.x, stick.z)
		if (long < 0.3) return false
		const place: Vec = this.fighter.place
		if (this.land.roof(place.x, place.z, Number.increment(place.y + this.fighter.alt)) < this.at.y + 2) return false
		this.passage.gather(this.at)
		return Array.some(this.feel.tops.behind, far => {
			const x = this.at.x + (stick.x * far) / long
			const z = this.at.z + (stick.z * far) / long
			if (exactHypot(x - place.x, z - place.z) > this.feel.tops.wide) return false
			return (
				(Array.some(this.feel.tops.steps, step => this.stands(x, this.at.y + step, z)) ||
					// Nowhere to stand, but a way through: over a wall he drops down behind it.
					(this.tows && this.passage.fits(this.spot.put(x, this.at.y + 0.1, z)))) &&
				this.comesOver()
			)
		})
	}

	// Nothing stands over the edge between him and that place.
	private comesOver() {
		const place: Vec = this.fighter.place
		const to = this.line.set(this.spot)
		to.y += 0.9
		return this.passage.clear(this.stick.put(place.x, to.y, place.z), to)
	}

	private stands(x: number, y: number, z: number) {
		const floor = this.passage.stands(this.spot.put(x, y, z))
		this.spot.y = Option.getOrElse(floor, () => y)
		return Option.isSome(floor)
	}

	// Off it: what it gave him fades once he stands, and he comes up over the edge.
	rest(dt: number) {
		this.down = smaller(Number.increment(this.down), BACK)
		if (this.fighter.alt <= 0) this.fresh = larger(0, this.fresh - dt)
		if (this.tops) this.climbs()
	}

	// Close under the edge until his boots are over it, then onto it, and there he stands still enough to stay.
	private climbs() {
		const fighter: Fighter = this.fighter
		const place: Vec = fighter.place
		const x = this.ledged.x - place.x
		const z = this.ledged.z - place.z
		const far = exactHypot(x, z)
		const under = this.ledged.y - place.y - fighter.alt
		if (fighter.act.name !== 'leap' || fighter.alt <= 0 || (fighter.vy < 0 && under > 0.5)) {
			this.tops = false
			return
		}
		const left = under > 0 ? larger(0, far - 1.5) : far
		const speed = smaller(this.feel.tops.fast, left * 9) / larger(far, 0.01)
		fighter.velocity.x = x * speed
		fighter.velocity.z = z * speed
	}

	keep(tape: Tape) {
		tape.keep(
			this,
			'round',
			'length',
			'hung',
			'skid',
			'steps',
			'spare',
			'tows',
			'lets',
			'fresh',
			'tops',
			'down',
			'ledged'
		)
		this.low = tape.num(this.low)
		this.reels = tape.num(this.reels)
		this.trod = tape.num(this.trod)
		this.beats = tape.num(this.beats)
		tape.nums(this.past)
		tape.nums(this.wants)
	}
}
