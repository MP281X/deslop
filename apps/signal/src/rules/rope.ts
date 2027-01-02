// Hanging on the hook. The rope only ever holds him back: his weight and what he brought along do the rest, and he keeps
// what he has when it lets him go.
import {Array, Number, Option} from 'effect'

import {exactExp, exactHypot} from './exact.ts'
import type {Fighter} from './fighter.ts'
import type {Handling} from './handling.ts'
import type {Land} from './land.ts'
import {clamp, f64, larger, lerp, smaller, smooth} from './math.ts'
import type {Flat} from './math.ts'
import {shoulderOf} from './passage.ts'
import type {Passage} from './passage.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {DT, LAND} from './wire.ts'

// What is kept of each step: where he was, how he went and how the ground lay under him, or what he could step over then
// would be a wall now.
const EACH = 9
// Steps that can be taken back.
export const BACK = 32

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
	// His speed as it bit.
	brought = 0
	// The thumb is off it already.
	lets = false
	// Steps since it set him down on his feet by itself, as far as they can be taken back.
	down = BACK
	// Seconds for which what a rope gave him still counts on the ground.
	fresh = 0
	// He goes up over the edge it held, to a place behind it.
	tops = false
	readonly ledged = new Vec()
	readonly past = new Float64Array(BACK * EACH)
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

	// The most speed this swing gives him.
	private get gives() {
		return clamp(this.brought + this.feel.gives, this.feel.easy, this.feel.most)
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
		this.brought = this.fast
		this.hung = 0
		this.skid = 0
		this.steps = 0
		this.spare = 0
		this.down = BACK
		if (fighter.alt <= 0) {
			fighter.leave(larger(this.feel.hops, fighter.vy))
			fighter.tell('jump', fighter.place, 1)
		}
		fighter.start('swing')
		fighter.gain.put(0, 0, 0)
		fighter.slow = this.feel.jolts
		if (this.round) this.slings()
		else this.snaps()
		this.notes()
	}

	// The first pull goes up the rope and into his shoulder.
	private snaps() {
		const way = this.line.difference(this.at, this.chest(this.spot)).unit()
		const by = this.feel.snaps
		this.fighter.velocity.x += way.x * by
		this.fighter.velocity.z += way.z * by
		this.fighter.vy += way.y * by * 0.5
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
		v.scale(smaller(fell / larger(this.flat, 0.01), this.feel.turns.ground))
		this.fighter.alt = high
		this.fighter.vy = larger(0, this.fighter.vy)
		this.skid += DT
	}

	// One step on it.
	sway(dt: number) {
		const fighter: Fighter = this.fighter
		const v: Vec = fighter.velocity
		this.hung += dt
		this.steps += 1
		if (this.ripe) this.spare += 1
		fighter.vy -= fighter.feel.fall.gravity * (fighter.vy > 0 ? this.feel.rises : this.feel.falls) * dt
		const way = this.line.difference(this.at, this.chest(this.spot))
		const far = larger(0.01, way.length())
		way.scale(1 / far)
		this.pumps(way, dt)
		this.winds(far, dt)
		this.tautens(way, far, dt)
		// What the rope alone gives him ends here; what he brought along or fell for is his.
		const over = this.fast - this.gives
		const keeps = over > 0 ? exactExp((-dt * this.feel.drags * over) / this.gives) : 1
		v.scale(keeps)
		fighter.vy *= keeps
		const skids: number = this.skid
		fighter.sail(dt)
		if (this.skid === skids && fighter.alt > 0.25) this.skid = 0
		this.notes()
	}

	// The stick swings him, never along the rope.
	private pumps(way: Vec, dt: number) {
		const want: Vec = this.fighter.want
		const wish = exactHypot(want.x, want.z)
		if (wish < 0.5) return
		const v: Vec = this.fighter.velocity
		const to = this.stick.put(want.x / wish, 0, want.z / wish)
		if (v.x * to.x + v.z * to.z > this.gives * 0.9) return
		to.add(way, -to.dot(way))
		v.x += to.x * this.feel.pumps * dt
		v.z += to.z * this.feel.pumps * dt
		this.fighter.vy += to.y * this.feel.pumps * dt
	}

	// It draws in: at once until his boots clear the ground, then slowly, and hanging still he climbs it.
	private winds(far: number, dt: number) {
		const short = this.round ? this.feel.shortRound : this.feel.short
		const place: Vec = this.fighter.place
		const clear = this.at.y - larger(place.y, this.land.water(place.x, place.z)) - 1.45 - this.feel.clears
		const fixed = larger(short, this.round ? far * 0.86 : clear)
		const goal = this.fighter.hook.who === LAND && this.fighter.hook.moving >= 0 ? short : fixed
		if (this.length > goal) {
			this.length = larger(goal, this.length - this.feel.takes * dt)
		} else if (!this.round && far >= this.length) {
			const still = this.hung > 0.5 && this.fast < this.feel.climbsBelow
			this.length = larger(short, this.length - (still ? this.feel.climbs : this.feel.winds) * dt)
		}
	}

	// What would take him further off than it is long is taken from his speed, and turned along the swing more than lost.
	private tautens(way: Vec, far: number, dt: number) {
		if (far <= this.length) return
		const v: Vec = this.fighter.velocity
		const comes = v.x * way.x + this.fighter.vy * way.y + v.z * way.z
		const asks = smaller((far - this.length) * 18, this.feel.takes * 1.25) - comes
		if (asks <= 0) return
		const by = smaller(asks, lerp(this.feel.bites, this.feel.bears, smooth(this.hung, 0, 0.14)) * dt)
		const was = this.fast
		v.x += way.x * by
		v.z += way.z * by
		this.fighter.vy += way.y * by
		const now: number = this.fast
		const keeps = now < was ? smaller(was / larger(now, 0.01), this.feel.turns.rope) : 1
		v.scale(keeps)
		this.fighter.vy *= keeps
	}

	// It has drawn him over the ground until he could as well stand, or up to where it can lift him no more.
	get grounded() {
		const isOver = this.at.y < this.fighter.place.y + this.fighter.alt + 1.45
		return this.skid > this.feel.skids && (this.round || this.flat < 6 || isOver)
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
			[place.x, place.y + fighter.alt, place.z, v.x, fighter.vy, v.z, rail.x, rail.z, fighter.ground.ride],
			(this.steps % BACK) * EACH
		)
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
		fighter.contact.leaves()
		this.down = BACK
		return by + since
	}

	// Free, with all he has. On his way up at a good slant the rope cracks and gives him a little more.
	loose(up = 0) {
		const fighter: Fighter = this.fighter
		const clean: Handling['rope']['clean'] = this.feel.clean
		const fast: number = this.fast
		const slant = fighter.vy / larger(fast, 0.01)
		const isClean = fast > clean.least && slant > clean.from && slant < clean.to
		const more = isClean ? larger(1, smaller(1 + clean.adds, this.feel.most / fast)) : 1
		fighter.velocity.scale(more)
		const rises = fighter.vy * more
		fighter.leave(up > 0 ? larger(up, rises + this.feel.jumps) : rises)
		fighter.contact.trust(fighter.place)
		fighter.kicked.put(0, 0, 0)
		fighter.gain.put(0, 0, 0)
		fighter.start('leap', {from: 'swing', t: 0.05})
		fighter.tell('letgo', fighter.rig.arms[0].hand.at, isClean ? 1.6 : 0.8)
	}

	// Off it with a jump. Under an eave the last tug takes him up where the stick points; away from a wall he kicks off it.
	leaps(stick: Flat) {
		const fighter: Fighter = this.fighter
		const wall = Array.findFirst(fighter.contact.touches, one => one.x * stick.x + one.z * stick.z > 0.2)
		const over = this.at.y + this.feel.tops.over - fighter.place.y - fighter.alt
		this.tops = !this.round && over > 0 && over < this.feel.tops.high && this.ledge(stick)
		if (this.tops) this.ledged.set(this.spot)
		const more = this.tops ? larger(0, this.ledged.y - this.at.y) : 0
		const up = Math.sqrt(2 * fighter.feel.fall.gravity * this.feel.rises * larger(0, over + more))
		this.loose(this.tops ? larger(this.feel.jumpsLeast, up) : this.feel.jumpsLeast)
		Option.map(wall, one => {
			const by = fighter.feel.jump.kicks - fighter.velocity.x * one.x - fighter.velocity.z * one.z
			fighter.velocity.x += one.x * by
			fighter.velocity.z += one.z * by
		})
		fighter.tell('jump', fighter.place, 1)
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
			return Array.some(this.feel.tops.steps, step => this.stands(x, this.at.y + step, z))
		})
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
			'brought',
			'lets',
			'fresh',
			'tops',
			'down',
			'ledged'
		)
		tape.nums(this.past)
	}
}
