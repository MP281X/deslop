import {assert, describe, it} from '@effect/vitest'

import {
	Array,
	Effect,
	Fiber,
	Function,
	Match,
	MutableRef,
	Number,
	Option,
	Predicate,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {CurrentGuest, GuestId} from '@deslop/runtime/shared/auth'

import {archive, readLobby} from './checkpoint.ts'
import {ADMIN_ONLY, AdminAction, LobbyAdmin, LobbyInput, LobbyJoin, SeatKey, LobbyVisitor} from './contract.ts'
import {Lobby} from './room.ts'
import type {Line} from './room.ts'
import {makeWorldLobby} from './server.ts'

import {Commands} from '#rules/commands.ts'
import {Country} from '#rules/country.ts'
import type {WireEvent} from '#rules/frame.ts'
import {Game} from '#rules/game.ts'
import {HERO_KIND} from '#rules/kinds.ts'
import {forRange, larger} from '#rules/math.ts'
import type {Spot} from '#rules/math.ts'
import {Phone} from '#rules/phone.ts'
import type {Puppet} from '#rules/puppet.ts'
import {SETTLEMENTS} from '#rules/settlements.ts'
import type {Vec} from '#rules/vector.ts'
import {ActorInput, BLOCK, FRIENDS, HZ, LANES, RUN, Word, wordOfGesture} from '#rules/wire.ts'
import {createTestLand} from '#test/land.ts'

// The connection nothing gets through on.
const STALLED = 2
// Steps a phone leads by for its own pictures, as the page does at sixty a second.
const LEAD = 2
// 150 ms in each direction.
const DELAY = 18
// Steps from the start of a dash to the next one's.
const PAUSE = HERO_KIND.handling.dash.pause * HZ
const FAR = {dashes: 0, delay: DELAY, late: 0}

type Connection = {
	// He does nothing but dash: steps between two presses.
	readonly dashes: number
	// Steps each way, and how many more what he asks takes in every other second.
	readonly delay: number
	readonly late: number
}

// The steps in which somebody's dashes began.
class Dashes {
	readonly steps = Array.empty<number>()

	see(game: Game, slot: number) {
		Option.map(game.m.fighter(slot), me => {
			const step = game.m.tick - (PAUSE - me.pause)
			if (me.pause <= PAUSE - HZ / 10 || Array.contains(this.steps, step)) return
			this.steps[this.steps.length] = step
		})
	}

	// Whether one asked for in this step began, at most as much later as is still let in.
	plays(asked: number) {
		return Array.some(this.steps, step => Number.between(step - asked, {maximum: 12, minimum: 0}))
	}
}

// One phone 150 ms away, both ways, each packet on the next of four connections.
class Friend {
	bytes = 0
	readonly slot: number
	private away: readonly {readonly at: number; readonly run: () => void}[] = []
	private playing = 0
	private readonly input = new ActorInput()
	private readonly lobby: Lobby
	private readonly delay: number
	private readonly dashes: number
	private readonly late: number
	readonly dashed = new Dashes()
	readonly blows = Array.empty<WireEvent>()
	phone: Option.Option<Phone> = Option.none()

	constructor(lobby: Lobby, key: string, options: Connection) {
		this.lobby = lobby
		this.delay = options.delay
		this.dashes = options.dashes
		this.late = options.late
		this.slot = Option.getOrElse(
			lobby.connect(key, {
				departed: Function.constUndefined,
				end: Function.constUndefined,
				names: Function.constUndefined,
				seals: Function.constUndefined,
				seed: state => {
					const copy = Float64Array.from(state)
					this.later(() => {
						this.take(copy)
					})
				},
				send: bytes => {
					this.bytes += bytes.byteLength
					this.later(() => {
						this.open.receive(bytes)
					})
				}
			}),
			Function.constant(-1)
		)
	}

	get open() {
		return Option.getOrThrow(this.phone)
	}

	private later(run: () => void, more = 0) {
		this.away = Array.append(this.away, {at: this.lobby.clock + this.delay + more, run})
	}

	private take(state: Float64Array) {
		Option.match(this.phone, {
			onNone: () => {
				const phone = new Phone(() => new Game(createTestLand()), this.slot, state)
				phone.show = Option.some(event => {
					if (event.n === 'hit' || event.n === 'parry' || event.n === 'crit' || event.n === 'block') {
						this.blows[this.blows.length] = event
					}
				})
				this.phone = Option.some(phone)
			},
			onSome: phone => {
				phone.realign(state)
			}
		})
	}

	// Run in together, cut, then circle while parrying and dodging.
	private ask(tick: number) {
		this.input.lock = FRIENDS
		if (tick < 120) {
			this.input.x = 0
			this.input.z = tick < 76 ? 1 : 0
			this.input.way = 0
			this.input.word = tick === 65 ? Word.Cut : Word.None
			return
		}
		if (this.dashes > 0) {
			// Up to the enemy, and aside from every blow.
			const me = Option.getOrThrow(this.open.live.m.fighter(this.slot))
			const pace = me.range > 2.4 ? 0.9 : 0
			this.input.x = Math.sin(me.toward) * pace
			this.input.z = Math.cos(me.toward) * pace
			this.input.way = me.toward + Math.PI / 2
			this.input.word = tick % this.dashes === 0 ? Word.Dodge : Word.None
			return
		}
		this.input.x = Math.sin(tick * 0.04 + this.slot) * 0.7
		this.input.z = Math.cos(tick * 0.04) * 0.7
		this.input.way = 0.5
		this.input.word = Match.value(tick % 45).pipe(
			Match.when(10, Function.constant(Word.Parry)),
			Match.when(28, Function.constant(Word.Dodge)),
			Match.when(40, Function.constant(Word.Cut)),
			Match.orElse(Function.constant(Word.None))
		)
	}

	play() {
		const here = Array.filter(this.away, one => one.at <= this.lobby.clock)
		this.away = Array.filter(this.away, one => one.at > this.lobby.clock)
		for (const one of here) one.run()
		if (Option.isNone(this.phone)) return
		const target = this.lobby.clock + this.delay + 2 * BLOCK
		while (this.open.now < target) {
			const tick = Number.increment(this.open.now)
			this.open.follow(target, () => {
				this.playing = Number.increment(this.playing)
				this.ask(this.playing)
				return this.input
			})
			this.dashed.see(this.open.live, this.slot)
			if (tick % BLOCK === 0 && (tick / BLOCK) % LANES !== STALLED) this.speak(this.open.mine.packet(tick))
		}
	}

	private speak(packet: Uint8Array) {
		this.bytes += packet.byteLength
		this.later(
			() => {
				assert.isTrue(this.lobby.hear(this.slot, packet))
			},
			Math.floor(this.lobby.clock / HZ) % 2 === 1 ? this.late : 0
		)
	}
}

function newLobby(enemies: number) {
	const game = new Game(createTestLand())
	game.start(0, enemies)
	return new Lobby(game, new Game(createTestLand()))
}

// One browser, on one network inside a wider one.
function guest(name: string, network: string, provider = `${network} provider`) {
	return CurrentGuest.of({
		id: GuestId.make(String.padStart(name, 32, '0')),
		isAdmin: false,
		networks: [network, provider]
	})
}
const ALONE = guest('a', 'home')

type PeerAsk = {readonly who: number; readonly word: number; readonly x: number; readonly z: number}
const STILL_ASK: PeerAsk = {who: -1, word: Word.None, x: 0, z: 0}

// One second each: there and back, aside, dashing, jumping, and standing.
const ROUTE: readonly ((t: number) => PeerAsk)[] = [
	() => ({...STILL_ASK, z: RUN}),
	() => ({...STILL_ASK, z: -RUN}),
	() => ({...STILL_ASK, x: RUN}),
	t => ({...STILL_ASK, word: t % 45 === 0 ? Word.Dodge : Word.None, z: 1}),
	t => ({...STILL_ASK, word: t % 50 === 0 ? Word.Jump : Word.None, x: -1})
]

class JitterPeer {
	phone: Option.Option<Phone> = Option.none()
	readonly slot: number
	private queue: readonly {readonly at: number; readonly run: () => void}[] = []
	private readonly input = new ActorInput()
	private lastDownAt = 0
	private readonly lobby: Lobby
	private readonly oneWay: number
	private seed: number
	private readonly move: boolean

	constructor(options: {
		readonly key: string
		readonly lobby: Lobby
		readonly move: boolean
		readonly oneWay: number
		readonly seed: number
	}) {
		this.lobby = options.lobby
		this.move = options.move
		this.oneWay = options.oneWay
		this.seed = options.seed
		this.slot = Option.getOrThrow(
			options.lobby.connect(options.key, {
				departed: Function.constUndefined,
				end: Function.constUndefined,
				names: Function.constUndefined,
				seals: Function.constUndefined,
				seed: state => {
					const copy = Float64Array.from(state)
					this.schedule(() => this.takeSeed(copy), {down: true, gapEnd: -1, gapStart: -1})
				},
				send: bytes => {
					this.schedule(() => this.takePacket(bytes), {
						down: true,
						gapEnd: this.move ? -1 : 4 * HZ + 30,
						gapStart: this.move ? -1 : 4 * HZ
					})
				}
			})
		)
	}

	private rand() {
		this.seed = (this.seed * 1_103_515_245 + 12_345) % 2_147_483_648
		return this.seed / 2_147_483_648
	}

	private schedule(
		fn: () => void,
		options: {readonly down: boolean; readonly gapEnd: number; readonly gapStart: number}
	) {
		const jitterTicks = Number.round(((this.rand() - 0.5) * 30 * HZ) / 1000, 0)
		const lossTicks = this.rand() < 0.02 ? Number.max(6, Number.round(this.oneWay * 3, 0)) : 0
		const raw = this.lobby.clock + Number.max(1, this.oneWay + jitterTicks) + lossTicks
		const gapped =
			this.lobby.clock >= options.gapStart && this.lobby.clock < options.gapEnd
				? Number.max(raw, options.gapEnd + this.oneWay)
				: raw
		const at = options.down ? Number.max(gapped, this.lastDownAt) : gapped
		if (options.down) this.lastDownAt = at
		this.queue = Array.append(this.queue, {at, run: fn})
	}

	private takeSeed(state: Float64Array) {
		Option.match(this.phone, {
			onNone: () => {
				this.phone = Option.some(new Phone(() => new Game(createTestLand()), this.slot, state))
			},
			onSome: p => {
				p.realign(state)
			}
		})
	}

	private takePacket(bytes: Uint8Array) {
		Option.map(this.phone, p => {
			const before: number = p.closed.m.tick
			p.receive(bytes)
			if (p.closed.m.tick > before) p.newsArrived((this.lobby.clock * 1000) / HZ)
		})
	}

	step(tick: number) {
		this.stepWith(tick, t => {
			const leg = this.move ? ROUTE[Math.floor(t / HZ) % 6] : undefined
			return Predicate.isUndefined(leg) ? STILL_ASK : leg(t)
		})
	}

	stepWith(tick: number, fill: (t: number) => PeerAsk) {
		const ready = Array.filter(this.queue, item => item.at <= tick)
		this.queue = Array.filter(this.queue, item => item.at > tick)
		for (const item of ready) item.run()
		const phone = Option.getOrUndefined(this.phone)
		if (Predicate.isUndefined(phone)) return
		const target = tick + this.oneWay + 2 * BLOCK + 2
		while (phone.now < target) {
			const nextTick = Number.increment(phone.now)
			phone.follow(target, t => {
				this.input.clear()
				const asked = fill(t)
				this.input.x = asked.x
				this.input.z = asked.z
				this.input.word = asked.word
				this.input.who = asked.who
				this.input.steer(this.input.stick)
				return this.input
			})
			if (nextTick % BLOCK === 0) this.tell(phone.mine.packet(nextTick))
		}
		if (tick % 2 === 0) phone.present((tick * 1000) / HZ)
	}

	private tell(packet: Uint8Array) {
		this.schedule(
			() => {
				this.lobby.hear(this.slot, packet)
			},
			{down: false, gapEnd: this.move ? 2 * HZ + 30 : -1, gapStart: this.move ? 2 * HZ : -1}
		)
	}
}

// How evenly somebody else's body goes on a screen, from picture to picture.
class Smooth {
	backward = 0
	freezes = 0
	maxOvershoot = 0
	private last = {returned: -Infinity, speed: 0, x: 0, y: 0, z: 0}

	see(viewer: JitterPeer, slot: number) {
		const puppet = Option.getOrUndefined(Option.flatMap(viewer.phone, phone => phone.puppet(slot)))
		if (Predicate.isUndefined(puppet) || !puppet.on) return
		const now = {
			returned: puppet.body.ground.returned,
			speed: puppet.speed,
			x: puppet.at.x,
			y: puppet.at.y,
			z: puppet.at.z
		}
		if (now.returned === this.last.returned) {
			this.measure(puppet, now.x - this.last.x, now.y - this.last.y, now.z - this.last.z)
		}
		this.last = now
	}

	private measure(puppet: Puppet, dx: number, dy: number, dz: number) {
		const dist = Math.hypot(dx, dy, dz)
		const fastest = larger(larger(puppet.speed, this.last.speed), 0.5)
		this.maxOvershoot = Number.max(this.maxOvershoot, dist - (fastest * 2) / HZ)
		if (puppet.speed > 1.5 && dist < 0.001) this.freezes += 1
		const way: Vec = puppet.body.velocity
		const flat = Math.hypot(dx, dz)
		const speed = Math.hypot(way.x, way.z)
		if (speed > 1.5 && flat > 0.01 && dx * way.x + dz * way.z < -0.6 * flat * speed) this.backward += 1
	}
}

type StepTracker = {has: boolean; max: number; prevSpeed: number; prevX: number; prevY: number; prevZ: number}

function trackOvershoot(tracker: StepTracker, pos: Spot, sp: number) {
	const out = tracker
	if (out.has) {
		const d = Math.hypot(pos.x - out.prevX, pos.y - out.prevY, pos.z - out.prevZ)
		out.max = Number.max(out.max, d - (larger(larger(sp, out.prevSpeed), 0.5) * 2) / HZ)
	}
	out.prevX = pos.x
	out.prevY = pos.y
	out.prevZ = pos.z
	out.prevSpeed = sp
	out.has = true
}

// A page that stands still in the middle of a run, and is asked for a dash as it wakes.
class Freeze {
	answeredTick = -1
	beforeZ = 0
	minAfterZ = Infinity
	private rightAfterZ = 0
	private pressed = false
	private readonly input = new ActorInput()
	private readonly start: number
	private readonly end: number
	constructor(start: number, end: number) {
		this.start = start
		this.end = end
	}

	steer(tick: number) {
		this.input.clear()
		this.input.z = 1
		if (tick >= this.end && !this.pressed) {
			this.input.word = Word.Dodge
			this.pressed = true
		}
		this.input.steer(this.input.stick)
		return this.input
	}

	see(tick: number, z: number) {
		if (tick === Number.decrement(this.start)) this.beforeZ = z
		if (tick === this.end) this.rightAfterZ = z
		if (tick < this.end || tick >= this.end + HZ) return
		this.minAfterZ = Number.min(this.minAfterZ, z)
		if (this.answeredTick < 0 && z > this.rightAfterZ + 0.08) this.answeredTick = tick - this.end
	}
}

function measureFreeze(rttMs: number, seconds = 1.5) {
	const oneWay = Number.max(1, Number.round((rttMs * 0.5 * HZ) / 1000, 0))
	const lobby = newLobby(0)
	const state = {
		disconnected: false,
		heard: 0,
		lastClock: 0,
		phone: Option.none<Phone>(),
		queue: Array.empty<{readonly at: number; readonly run: () => void}>()
	}
	const slot = Option.getOrThrow(
		lobby.connect(`freeze-${rttMs}`, {
			departed: Function.constUndefined,
			end: () => {
				state.disconnected = true
			},
			names: Function.constUndefined,
			seals: Function.constUndefined,
			seed: snap => {
				const copy = Float64Array.from(snap)
				state.queue = Array.append(state.queue, {
					at: lobby.clock + oneWay,
					run: () => {
						state.phone = Option.some(new Phone(() => new Game(createTestLand()), slot, copy))
					}
				})
			},
			send: bytes => {
				const snapClock = lobby.clock
				const snapHeard = lobby.seats[slot]?.commands.heard ?? 0
				state.queue = Array.append(state.queue, {
					at: lobby.clock + oneWay,
					run: () => {
						state.lastClock = snapClock
						state.heard = Number.max(state.heard, snapHeard)
						Option.map(state.phone, p => {
							p.receive(bytes)
						})
					}
				})
			}
		})
	)
	const freezeStart = 2 * HZ
	const freezeEnd = freezeStart + Number.round(seconds * HZ, 0)
	const check = new Freeze(freezeStart, freezeEnd)
	const here = new Dashes()
	const there = new Dashes()
	forRange(0, 5 * HZ, tick => {
		lobby.pulse()
		there.see(lobby.game, slot)
		// Between the two the page's main thread is frozen.
		if (tick >= freezeStart && tick < freezeEnd) return
		// The first picture comes before the news that waited.
		const ready = Array.filter(state.queue, item => item.at <= tick && tick !== freezeEnd)
		state.queue = Array.filter(state.queue, item => item.at > tick || tick === freezeEnd)
		for (const item of ready) item.run()
		Option.map(state.phone, phone => {
			phone.play(
				{
					clock: state.lastClock,
					estimate: tick + oneWay + BLOCK + LEAD,
					heard: state.heard,
					woke: tick >= freezeEnd && tick < freezeEnd + HZ / 2
				},
				() => check.steer(tick),
				(_step, bytes) => {
					state.queue = Array.append(state.queue, {
						at: lobby.clock + oneWay,
						run: () => {
							lobby.hear(slot, bytes)
						}
					})
				}
			)
			here.see(phone.live, slot)
			if (tick % 2 === 0) phone.present((tick * 1000) / HZ)
			check.see(tick, phone.shown[slot]?.path.at.z ?? 0)
		})
	})
	return {
		answeredTick: check.answeredTick,
		beforeZ: check.beforeZ,
		disconnected: state.disconnected,
		here: here.steps,
		minAfterZ: check.minAfterZ,
		refused: lobby.seats[slot]?.commands.refused ?? -1,
		there: there.steps
	}
}

function measureHookPull(rttMs: number) {
	const oneWay = Number.max(1, Number.round((rttMs * 0.5 * HZ) / 1000, 0))
	const lobby = newLobby(0)
	const puller = new JitterPeer({key: `puller-${rttMs}`, lobby, move: false, oneWay, seed: 3100 + rttMs})
	const prey = new JitterPeer({key: `prey-${rttMs}`, lobby, move: false, oneWay, seed: 4100 + rttMs})
	const pupTrack: StepTracker = {has: false, max: 0, prevSpeed: 0, prevX: 0, prevY: 0, prevZ: 0}
	const selfTrack: StepTracker = {has: false, max: 0, prevSpeed: 0, prevX: 0, prevY: 0, prevZ: 0}
	const flags = {pulled: false}
	for (const tick of Array.range(0, Number.decrement(4 * HZ))) {
		lobby.pulse()
		puller.stepWith(tick, t => (t === 2 * HZ ? {...STILL_ASK, who: prey.slot, word: Word.Hook} : STILL_ASK))
		prey.stepWith(tick, t => (t < Number.round(1.1 * HZ, 0) ? {...STILL_ASK, z: RUN} : STILL_ASK))
		if (Option.getOrUndefined(lobby.game.m.fighter(prey.slot))?.hook.towed === true) flags.pulled = true
		if (tick >= Number.round(1.8 * HZ, 0) && tick % 2 === 0) {
			pipe(
				puller.phone,
				Option.flatMap(p => p.puppet(prey.slot)),
				Option.map(pup => {
					if (pup.on) trackOvershoot(pupTrack, pup.at, pup.speed)
				})
			)
			Option.map(prey.phone, phone => {
				const shown = phone.shown[prey.slot]
				const live = Option.getOrUndefined(phone.live.m.fighter(prey.slot))
				if (shown?.on !== true || Predicate.isUndefined(live)) return
				const sp =
					live.act.flies || live.hook.towed
						? Number.max(HERO_KIND.handling.hook.speed, HERO_KIND.handling.rope.most)
						: Math.hypot(live.velocity.x, live.vy + live.ground.rise, live.velocity.z)
				trackOvershoot(selfTrack, shown.path.at, sp)
			})
		}
	}
	return {
		preyFaults: Option.getOrThrow(prey.phone).faults,
		pulled: flags.pulled,
		pullerFaults: Option.getOrThrow(puller.phone).faults,
		pupMax: pupTrack.max,
		selfMax: selfTrack.max
	}
}

// The first state comes with the next step of the world.
const soon = Effect.fnUntraced(function* <A, E, R>(run: Effect.Effect<A, E, R>) {
	const fiber = yield* Effect.forkChild(run)
	yield* Effect.yieldNow
	yield* TestClock.adjust('100 millis')
	return yield* Fiber.join(fiber)
})

function walking(tick: number) {
	const input = new ActorInput()
	input.z = 1
	const commands = new Commands()
	commands.put(tick, input)
	return commands.packet(tick)
}

function findDistrictSite(country: Country, options: {readonly shrine: boolean}) {
	const found: {site: ReturnType<Country['site']>} = {site: undefined}
	forRange(-12, 13, i => {
		forRange(-12, 13, j => {
			if (Predicate.isNotUndefined(found.site)) return
			const candidate = country.map.districts.of(i, j)
			if (Predicate.isUndefined(candidate)) return
			if (options.shrine ? candidate.kind === 'shrine' : Option.isNone(SETTLEMENTS[candidate.kind].trial)) {
				found.site = candidate
			}
		})
	})
	return Option.getOrThrow(Option.fromUndefinedOr(found.site))
}

const silent: Line = {
	departed: Function.constUndefined,
	end: Function.constUndefined,
	names: Function.constUndefined,
	seals: Function.constUndefined,
	seed: Function.constUndefined,
	send: Function.constUndefined
}

describe('one lobby', () => {
	it('cuts both views to an out-of-sight friend without healing or losing the landing on return', () => {
		const far = {x: 24_000, y: 198, yaw: 0, z: -13_000}
		const base = createTestLand()
		const land = {
			...base,
			floor: (x: number, z: number, y: number) => (x > 1000 ? far.y : base.floor(x, z, y)),
			ground: (x: number, z: number) => (x > 1000 ? far.y : base.ground(x, z))
		}
		const lobby = new Lobby(new Game(land), new Game(land))
		const copy = new Game(land)
		const source = Option.getOrThrow(
			lobby.connect('source', {
				...silent,
				seed: page => {
					assert.isTrue(copy.load(page))
				}
			})
		)
		const target = Option.getOrThrow(lobby.connect('target', silent))
		lobby.game.m.relocate(target, far)
		const player = Option.getOrThrow(lobby.game.m.fighter(source))
		player.hp = 41
		player.keepAlive(1)
		lobby.game.read()
		forRange(0, BLOCK, () => {
			lobby.pulse()
		})
		assert.isFalse(copy.v[target]?.on)
		lobby.game.spawnAhead(source, 'half')
		const half = Option.getOrThrow(lobby.game.m.fighter(FRIENDS))
		half.start('reach', {t: 1})
		half.drawn.whom = source
		half.drawn.grasp = 0.1
		const visit = Option.getOrThrow(Array.get(lobby.seats, target)).visit
		assert.strictEqual(lobby.meet(source, visit), 'arrived')
		assert.isTrue(copy.v[target].on)
		assert.isFalse(half.drawn.holds)
		forRange(0, 30, () => {
			lobby.game.step([])
			copy.step([])
		})
		assert.isTrue(lobby.seats[target]?.sight.sees(source))
		const arrived = Option.getOrThrow(copy.m.fighter(source))
		assert.strictEqual(arrived.hp, 41)
		assert.strictEqual(arrived.immune, player.immune)
		assert.strictEqual(arrived.least, 1)
		assert.strictEqual(arrived.place.y, far.y)
		assert.closeTo(Math.hypot(arrived.place.x - far.x, arrived.place.z - far.z), 1.5, 0.01)
		const line = Option.getOrThrow(lobby.seats[source]?.line ?? Option.none())
		lobby.disconnect(source, line, {lost: false})
		const returned = Option.getOrThrow(lobby.connect('source', silent))
		assert.deepStrictEqual(Option.getOrThrow(lobby.game.m.fighter(returned)).place, arrived.place)
	})

	it('skips a standing character and a solid post when picking the nearest landing', () => {
		const lobby = newLobby(0)
		const caller = Option.getOrThrow(lobby.connect('caller', silent))
		const target = Option.getOrThrow(lobby.connect('target', silent))
		const post = {x: 4.4, y: 0, yaw: 0, z: 2}
		lobby.game.m.relocate(target, {...post, z: 0.5})
		const occupied = {x: 5.41, y: 0, yaw: 0, z: -0.61}
		lobby.game.join(FRIENDS, Option.some(occupied))
		lobby.game.read()
		assert.strictEqual(lobby.meet(caller, Option.getOrThrow(Array.get(lobby.seats, target)).visit), 'arrived')
		const at = Option.getOrThrow(lobby.game.m.fighter(caller)).place
		assert.isAtLeast(Math.hypot(at.x - post.x, at.z - post.z), 0.5)
		assert.isAtLeast(Math.hypot(at.x - occupied.x, at.z - occupied.z), 1.1)
	})

	it('comes up behind a friend who faces an enemy, and face to face with one who does not', () => {
		const lobby = newLobby(0)
		const caller = Option.getOrThrow(lobby.connect('caller', silent))
		const target = Option.getOrThrow(lobby.connect('target', silent))
		const visit = Option.getOrThrow(Array.get(lobby.seats, target)).visit
		const friend = {x: 0, y: 0, yaw: 0, z: 0}
		function ahead() {
			lobby.game.m.relocate(target, friend)
			lobby.game.read()
			assert.strictEqual(lobby.meet(caller, visit), 'arrived')
			return Option.getOrThrow(lobby.game.m.fighter(caller)).place.z
		}
		assert.isAbove(ahead(), 0)
		lobby.game.join(FRIENDS, Option.some({x: 0, y: 0, yaw: Math.PI, z: 24}))
		assert.isBelow(ahead(), 0)
	})

	it('leaves the caller alone when the selected visit ends, even in a reused seat', () => {
		const lobby = newLobby(0)
		const caller = Option.getOrThrow(lobby.connect('caller', silent))
		const slot = Option.getOrThrow(lobby.connect('old', silent, 'GULL'))
		const visit = Option.getOrThrow(Array.get(lobby.seats, slot)).visit
		const before = Option.getOrThrow(lobby.game.m.fighter(caller))
		lobby.disconnect(slot, silent, {lost: true})
		assert.strictEqual(lobby.meet(caller, visit), 'gone')
		assert.deepStrictEqual(lobby.connect('new', silent, 'GULL'), Option.some(slot))
		assert.strictEqual(lobby.meet(caller, visit), 'gone')
		assert.strictEqual(lobby.meet(caller, Option.getOrThrow(Array.get(lobby.seats, caller)).visit), 'gone')
		assert.strictEqual(Option.getOrThrow(lobby.game.m.fighter(caller)), before)
	})

	it('does not land in water, below terrain, beneath a low roof or over a void', () => {
		const base = createTestLand()
		const land = {
			...base,
			floor: (x: number, z: number, y: number) => (z > 40 ? -Infinity : base.floor(x, z, y)),
			ground: (x: number, z: number) => (z > 34 ? 20 : base.ground(x, z)),
			roof: (_x: number, z: number) => (z > 30 && z <= 34 ? 6 : Infinity),
			water: (_x: number, z: number) => (z > 20 && z <= 30 ? 10 : -Infinity)
		}
		const lobby = new Lobby(new Game(land), new Game(land))
		const caller = Option.getOrThrow(lobby.connect('caller', silent))
		const target = Option.getOrThrow(lobby.connect('target', silent))
		const before = Option.getOrThrow(lobby.game.m.fighter(caller))
		lobby.game.m.relocate(target, {x: 0, y: 5, yaw: 0, z: 34})
		lobby.game.read()
		assert.strictEqual(lobby.meet(caller, Option.getOrThrow(Array.get(lobby.seats, target)).visit), 'blocked')
		assert.strictEqual(Option.getOrThrow(lobby.game.m.fighter(caller)), before)
	})

	it('keeps the replacement line when ending the old one immediately disconnects it', () => {
		const lobby = newLobby(0)
		const first: Line = {
			...silent,
			end() {
				lobby.disconnect(0, first, {lost: true})
			}
		}
		assert.deepStrictEqual(lobby.connect('friend-alpha', first), Option.some(0))
		assert.deepStrictEqual(lobby.connect('friend-alpha', silent), Option.some(0))
		assert.deepStrictEqual(lobby.connect('friend-bravo', silent), Option.some(1))
		assert.strictEqual(lobby.game.m.on[0], 1)
	})

	it('forgets what a replaced line asked of steps to come and hears the new one from the start', () => {
		const lobby = newLobby(0)
		const slot = Option.getOrThrow(lobby.connect('friend-alpha', silent))
		const seat = Option.getOrThrow(Array.get(lobby.seats, slot))
		const input = new ActorInput()
		const old = new Commands()
		input.word = Word.Jump
		old.put(20, input)
		assert.isTrue(lobby.hear(slot, old.packet(40)))
		assert.strictEqual(seat.commands.heard, 40)

		lobby.connect('friend-alpha', silent)
		assert.strictEqual(seat.commands.heard, 0)
		const next = new Commands()
		input.word = Word.None
		input.z = 1
		forRange(1, 13, tick => {
			next.put(tick, input)
		})
		assert.isTrue(lobby.hear(slot, next.packet(12)))
		assert.strictEqual(seat.commands.heard, 12)
		const me = Option.getOrThrow(lobby.game.m.fighter(slot))
		const from = {x: me.place.x, z: me.place.z}
		forRange(0, 30, () => {
			lobby.pulse()
			assert.strictEqual(me.alt, 0)
		})
		assert.isAbove(Math.hypot(me.place.x - from.x, me.place.z - from.z), 0.05)
	})

	it.each([
		{ends: [300, 301, 302], name: 'each heard by itself', words: [Word.Charge, Word.Heavy]},
		{ends: [299, 302], name: 'heard at once', words: [Word.Charge, Word.Heavy]},
		{ends: [299, 300, 303], name: 'beside a parry in time', words: [Word.Touch, Word.Parry]},
		{ends: [300, 303], name: 'of the same kind', words: [Word.Cut, Word.Cut]},
		{ends: [298, 300, 303], name: 'of three, two of them late', words: [Word.Touch, Word.Charge, Word.Heavy]}
	])('does what was pressed in the order it was pressed when the first came late: $name', row => {
		const input = new ActorInput()
		const mine = new Commands()
		const heard = new Commands()
		const first = 302 - row.words.length
		forRange(270, 304, tick => {
			input.word = row.words[tick - first] ?? Word.None
			mine.put(tick, input)
		})
		for (const end of row.ends) heard.hear(mine.packet(end), end, 300)
		const words = Array.map([301, 302, 303, 304], tick => wordOfGesture(heard.asked(tick).gesture))
		assert.deepStrictEqual(words, Array.take([...row.words, Word.None, Word.None, Word.None], 4))
	})

	it('goes on with the lock he asked for last when an earlier press was late', () => {
		const input = new ActorInput()
		const mine = new Commands()
		const heard = new Commands()
		function press(tick: number, word: number, lock: number) {
			input.word = word
			input.lock = lock
			mine.put(tick, input)
			heard.hear(mine.packet(tick), tick, 300)
		}
		press(300, Word.Let, FRIENDS)
		press(301, Word.None, Number.increment(FRIENDS))
		heard.carry(302)
		heard.get(302, input)
		assert.strictEqual(input.lock, Number.increment(FRIENDS))
	})

	it('keeps a late press when the line changes, and does what the new one asks after it', () => {
		const input = new ActorInput()
		const heard = new Commands()
		function says(word: number, tick: number) {
			const mine = new Commands()
			input.word = word
			mine.put(tick, input)
			heard.hear(mine.packet(tick), tick, 300)
		}
		says(Word.Charge, 300)
		says(Word.Heavy, 301)
		heard.reopen(300)
		says(Word.Jump, 301)
		const words = Array.map([301, 302, 303], tick => wordOfGesture(heard.asked(tick).gesture))
		assert.deepStrictEqual(words, [Word.Charge, Word.Jump, Word.None])
	})

	it('sends a press with the picture it was made in', () => {
		const game = new Game(createTestLand())
		game.start(1)
		const state = new Float64Array(game.size)
		game.save(state)
		const phone = new Phone(() => new Game(createTestLand()), 0, state)
		const input = new ActorInput()
		const sent = new Commands()
		const now = game.m.tick + 4
		input.word = Word.Cut
		phone.play(
			{clock: game.m.tick, estimate: now, heard: game.m.tick, woke: false},
			() => input,
			(_, bytes) => {
				sent.hear(bytes, now, game.m.tick)
			}
		)
		assert.strictEqual(wordOfGesture(sent.asked(now).gesture), Word.Cut)
	})

	it.each([
		{how: 'replaced', lost: false},
		{how: 'lost and opened again', lost: true}
	])('does not do a press again that a line $how says again', line => {
		const lobby = newLobby(0)
		const slot = Option.getOrThrow(lobby.connect('friend-alpha', silent))
		const seat = Option.getOrThrow(Array.get(lobby.seats, slot))
		const input = new ActorInput()
		const mine = new Commands()
		forRange(1, 40, tick => {
			input.word = tick === 10 ? Word.Jump : Word.None
			mine.put(tick, input)
		})
		lobby.hear(slot, mine.packet(12))
		while (lobby.game.m.tick < 12) lobby.pulse()
		if (line.lost) lobby.disconnect(slot, silent, {lost: true})
		lobby.connect('friend-alpha', silent)
		const settled: number = lobby.game.m.tick
		assert.isTrue(lobby.hear(slot, mine.packet(settled + 6)))
		forRange(1, 7, by => {
			seat.commands.get(settled + by, input)
			assert.strictEqual(input.word, Word.None)
		})
	})

	it('keeps two phones in the same fight, 150 ms away and with one connection stalled', () => {
		const lobby = newLobby(1)
		const first = new Friend(lobby, 'friend-one', FAR)
		const second = new Friend(lobby, 'friend-two', FAR)
		const friends = [first, second]
		const seconds = 8
		forRange(0, seconds * HZ, () => {
			lobby.pulse()
			for (const friend of friends) friend.play()
		})
		assert.isTrue(Array.some(first.blows, event => event.n === 'hit'))
		assert.deepEqual(first.blows, second.blows)
		for (const friend of friends) {
			assert.strictEqual(lobby.seats[friend.slot]?.commands.refused, 0)
			assert.strictEqual(friend.open.faults, 0)
			assert.isAbove(friend.open.closed.m.tick, seconds * HZ - (2 * DELAY + 3 * BLOCK))
			assert.isAtMost(friend.open.shown[friend.slot]?.peak ?? 1, 0.1)
			assert.isBelow(friend.bytes / seconds, 20_000)
		}
	})

	it.each([
		{late: 0, ms: 40},
		{late: 0, ms: 80},
		{late: 0, ms: 150},
		{late: 2, ms: 40},
		{late: 2, ms: 80},
		{late: 2, ms: 150}
	])('never takes back a dash that began on a phone $ms ms away and heard $late steps late', row => {
		const lobby = newLobby(1)
		const friend = new Friend(lobby, 'friend-one', {
			dashes: 17,
			delay: Math.ceil((row.ms * HZ) / 1000),
			late: row.late === 0 ? 0 : 2 * BLOCK + row.late
		})
		const dashed = new Dashes()
		forRange(0, 18 * HZ, () => {
			lobby.pulse()
			dashed.see(lobby.game, friend.slot)
			friend.play()
		})
		const last = Option.getOrThrow(Array.last(dashed.steps))
		assert.isAbove(dashed.steps.length, 8)
		// Some were given back.
		assert.isTrue(
			Array.some(dashed.steps, (step, nth) => step - (dashed.steps[Number.decrement(nth)] ?? -PAUSE) < PAUSE)
		)
		if (row.late === 0) {
			assert.deepStrictEqual(Array.take(friend.dashed.steps, dashed.steps.length), dashed.steps)
			return
		}
		// One heard late begins with the next step that is still open. Whether it saved him is seen only then, so one that the
		// phone gave back may have to wait after all.
		assert.isAbove(lobby.seats[friend.slot]?.commands.refused ?? 0, 0)
		const waited = Array.filter(
			friend.dashed.steps,
			(step, nth) => step <= last && step - (friend.dashed.steps[Number.decrement(nth)] ?? -PAUSE) >= PAUSE
		)
		assert.isAbove(waited.length, 8)
		assert.deepStrictEqual(
			Array.filter(waited, step => !dashed.plays(step)),
			[]
		)
	})

	it.each([
		{late: 2, ms: 40},
		{late: 2, ms: 80},
		{late: 2, ms: 150},
		{late: 8, ms: 40},
		{late: 8, ms: 80},
		{late: 8, ms: 150},
		{late: 6, ms: 40},
		{late: 6, ms: 80},
		{late: 6, ms: 150}
	])('goes on showing a dash heard $late steps late from $ms ms away', row => {
		const lobby = newLobby(0)
		const friend = new Friend(lobby, 'friend-one', {
			dashes: 125,
			delay: Math.ceil((row.ms * HZ) / 1000),
			late: 2 * BLOCK + row.late
		})
		const seen = {least: 0, pause: 0}
		forRange(0, 18 * HZ, () => {
			lobby.pulse()
			friend.play()
			const pause = Option.match(friend.phone, {
				onNone: Function.constant(0),
				onSome: phone =>
					Option.match(phone.live.m.fighter(friend.slot), {onNone: Function.constant(0), onSome: me => me.pause})
			})
			seen.least = Number.min(seen.least, pause - seen.pause)
			seen.pause = pause
		})
		assert.isAbove(lobby.seats[friend.slot]?.commands.refused ?? 0, 0)
		assert.isAtLeast(seen.least, -BLOCK)
	})

	it('goes on without somebody silent, and keeps his place for twenty seconds', () => {
		const lobby = newLobby(0)
		assert.deepStrictEqual(lobby.connect('player-silent', silent), Option.some(0))
		forRange(0, 2 * BLOCK, () => {
			lobby.pulse()
		})
		assert.isAbove(lobby.game.m.tick, 0)
		forRange(2 * BLOCK, 200, () => {
			lobby.pulse()
		})
		assert.isAtLeast(lobby.game.m.tick, 199)
		lobby.hear(0, walking(Number.increment(lobby.clock)))
		lobby.disconnect(0, silent, {lost: true})
		forRange(0, 19 * HZ, () => {
			lobby.pulse()
		})
		assert.deepStrictEqual(lobby.connect('player-other', silent), Option.some(1))
		assert.deepStrictEqual(lobby.connect('player-silent', silent), Option.some(0))
		lobby.disconnect(0, silent, {lost: true})
		forRange(0, 21 * HZ, () => {
			lobby.pulse()
		})
		assert.strictEqual(lobby.game.m.on[0], 0)
		assert.deepStrictEqual(lobby.connect('player-third', silent), Option.some(0))
	})

	it('takes a silent body off the field while keeping its place and health for its owner', () => {
		const lobby = newLobby(0)
		lobby.connect('friend-alpha', silent)
		lobby.hear(0, walking(1))
		const hero = Option.getOrThrow(lobby.game.m.fighter(0))
		hero.hp = 73
		forRange(0, 3 * HZ + 5, () => {
			lobby.pulse()
		})
		assert.isFalse(lobby.game.m.fighting(0))
		assert.isFalse(lobby.game.v[0]?.on ?? true)
		const next = Option.getOrThrow(readLobby(createTestLand, archive(lobby)))
		assert.isFalse(next.game.m.fighting(0))
		assert.deepStrictEqual(next.connect('friend-alpha', silent), Option.some(0))
		assert.strictEqual(next.game.v[0]?.hp, 73)
		assert.strictEqual(next.game.v[0]?.x, hero.place.x)
	})

	it('remembers the landing but not a seat when the line drops before the first input', () => {
		const lobby = newLobby(0)
		const slot = Option.getOrThrow(lobby.connect('opening', silent))
		lobby.game.m.relocate(slot, {x: 1, y: lobby.game.land.floor(1, 55, 10), yaw: 0, z: 55})
		lobby.game.read()
		lobby.disconnect(slot, silent, {lost: true})
		assert.deepStrictEqual(lobby.connect('other', silent), Option.some(slot))
		const back = Option.getOrThrow(lobby.connect('opening', silent))
		assert.strictEqual(lobby.game.v[back]?.z, 55)
		lobby.disconnect(back, silent, {lost: false})
		assert.isFalse(lobby.holds(back))
		const reopened = Option.getOrThrow(lobby.connect('opening', silent))
		assert.strictEqual(lobby.game.v[reopened]?.z, 55)
	})

	it('brings back who left in the air to where he last stood', () => {
		const lobby = newLobby(0)
		const slot = Option.getOrThrow(lobby.connect('flying', silent))
		lobby.game.m.relocate(slot, {x: 1, y: lobby.game.land.floor(1, 55, 10), yaw: 0, z: 55})
		const me = Option.getOrThrow(lobby.game.m.fighter(slot))
		me.ground.safe.set(me.place)
		me.place.z = 70
		me.alt = 6
		lobby.game.read()
		lobby.disconnect(slot, silent, {lost: false})
		const back = Option.getOrThrow(lobby.connect('flying', silent))
		assert.strictEqual(lobby.game.v[back]?.z, 55)
	})

	it('reserves seats for players, not for unused connections', () => {
		const lobby = newLobby(0)
		lobby.connect('unused-seat', silent)
		lobby.disconnect(0, silent, {lost: true})
		assert.strictEqual(lobby.game.m.on[0], 0)
		forRange(0, FRIENDS, slot => {
			assert.deepStrictEqual(lobby.connect(`friend-number-${slot}`, silent), Option.some(slot))
		})
		lobby.hear(0, walking(1))
		lobby.disconnect(0, silent, {lost: true})
		assert.isTrue(Option.isNone(lobby.connect('new-player', silent)))
		const next = Option.getOrThrow(readLobby(createTestLand, archive(lobby)))
		assert.deepStrictEqual(next.connect('new-player', silent), Option.some(1))
		assert.deepStrictEqual(next.connect('friend-number-0', silent), Option.some(0))
		lobby.clock = 20 * HZ
		assert.deepStrictEqual(lobby.connect('new-player', silent), Option.some(1))
		assert.deepStrictEqual(lobby.connect('friend-number-0', silent), Option.some(0))
	})

	it('does not renew a silent seat by reopening it or sending a neutral stick', () => {
		const lobby = newLobby(0)
		forRange(0, FRIENDS, slot => {
			lobby.connect(`friend-number-${slot}`, silent)
		})
		lobby.clock = 19 * HZ
		lobby.connect('friend-number-0', silent)
		lobby.hear(0, new Commands().packet(Number.increment(lobby.clock)))
		assert.isFalse(lobby.seats[0]?.played)
		lobby.clock = 20 * HZ
		assert.deepStrictEqual(lobby.connect('new-player', silent), Option.some(0))
	})

	it('lets leases expire while an empty world sleeps without advancing the fight', () => {
		const lobby = newLobby(0)
		lobby.connect('friend-alpha', silent)
		lobby.hear(0, walking(1))
		lobby.disconnect(0, silent, {lost: true})
		lobby.wake(15 * HZ)
		assert.strictEqual(lobby.game.m.on[0], 0)
		assert.isFalse(lobby.seats[0]?.isFree ?? true)
		lobby.wake(6 * HZ)
		assert.strictEqual(lobby.game.m.on[0], 0)
		assert.strictEqual(lobby.clock, 0)
	})

	it('preserves a player world position across backgrounding for up to 10 minutes without teleporting to start', () => {
		const lobby = newLobby(0)
		lobby.connect('friend-wanderer', silent)
		lobby.hear(0, walking(1))
		const hero = Option.getOrThrow(lobby.game.m.fighter(0))
		hero.place.x = 1
		hero.place.z = 55
		hero.place.y = lobby.game.land.floor(1, 55, 10)
		lobby.game.read()
		lobby.disconnect(0, silent, {lost: false})
		// Sleep past the seat lease. A rush of unfinished arrivals cannot displace him.
		lobby.wake(9 * 60 * HZ)
		assert.isTrue(lobby.seats[0]?.isFree ?? false)
		forRange(0, 70, n => {
			const arrival = Option.getOrThrow(lobby.connect(`arrival-${n}`, silent))
			lobby.disconnect(arrival, silent, {lost: true})
		})
		const slot = Option.getOrThrow(lobby.connect('friend-wanderer', silent))
		const returned = Option.getOrThrow(Array.get(lobby.game.v, slot))
		assert.closeTo(returned.x, 1, 1)
		assert.closeTo(returned.z, 55, 1)
	})

	it('moves a reconnecting player to nearest safe ground ~15 m away when an active enemy sits on their spot', () => {
		const lobby = newLobby(0)
		lobby.connect('friend-fighter', silent)
		lobby.hear(0, walking(1))
		const hero = Option.getOrThrow(lobby.game.m.fighter(0))
		const groundY = lobby.game.land.floor(1, 55, 10)
		hero.place.x = 1
		hero.place.z = 55
		hero.place.y = groundY
		lobby.game.join(FRIENDS, Option.some({x: 1, y: groundY, yaw: 0, z: 56}))
		lobby.game.read()
		lobby.disconnect(0, silent, {lost: false})
		lobby.wake(5 * 60 * HZ)
		const slot = Option.getOrThrow(lobby.connect('friend-fighter', silent))
		const returned = Option.getOrThrow(Array.get(lobby.game.v, slot))
		const fromSaved = Math.hypot(Number.decrement(returned.x), returned.z - 55)
		const fromEnemy = Math.hypot(Number.decrement(returned.x), returned.z - 56)
		assert.isAtLeast(fromEnemy, 14.5)
		assert.isAtMost(fromSaved, 36)
	})

	it('preserves the last calm spot when disconnecting while down and returning after the seat lease', () => {
		const lobby = newLobby(0)
		lobby.connect('friend-downed', silent)
		lobby.hear(0, walking(1))
		const hero = Option.getOrThrow(lobby.game.m.fighter(0))
		const calmY = lobby.game.land.floor(1, 50, 10)
		hero.place.x = 1
		hero.place.z = 50
		hero.place.y = calmY
		lobby.game.read()
		lobby.game.friends[0]?.rest(Option.getOrThrow(Array.get(lobby.game.v, 0)))
		hero.hp = 0
		lobby.game.read()
		lobby.disconnect(0, silent, {lost: false})
		lobby.wake(60 * HZ)
		const slot = Option.getOrThrow(lobby.connect('friend-downed', silent))
		const returned = Option.getOrThrow(Array.get(lobby.game.v, slot))
		assert.closeTo(returned.x, 1, 1)
		assert.closeTo(returned.z, 50, 1)
	})

	it('resumes the fight and keeps the right seat when friends return in reverse order', () => {
		const lobby = newLobby(1)
		lobby.connect('friend-alpha', silent)
		lobby.hear(0, walking(1))
		lobby.connect('friend-bravo', silent)
		lobby.hear(1, walking(1))
		forRange(0, HZ, () => {
			lobby.pulse()
		})
		const body = Option.getOrThrow(lobby.game.m.fighter(1))
		body.hp = 71
		const saved = archive(lobby)
		const next = Option.getOrThrow(readLobby(createTestLand, saved))
		assert.strictEqual(next.clock, lobby.game.m.tick)
		assert.deepStrictEqual(next.connect('friend-bravo', silent), Option.some(1))
		assert.deepStrictEqual(next.connect('friend-alpha', silent), Option.some(0))
		assert.strictEqual(next.game.v[1]?.hp, 71)
		assert.isTrue(Option.isNone(readLobby(createTestLand, saved.subarray(0, 30))))
	})

	it('puts who comes back long after a restart where they stood', () => {
		const lobby = newLobby(0)
		lobby.connect('friend-wanderer', silent)
		lobby.hear(0, walking(1))
		const hero = Option.getOrThrow(lobby.game.m.fighter(0))
		hero.place.x = 1
		hero.place.z = 55
		hero.place.y = lobby.game.land.floor(1, 55, 10)
		const next = Option.getOrThrow(readLobby(createTestLand, archive(lobby)))
		// Longer than the seat is kept.
		next.wake(120 * HZ)
		const slot = Option.getOrThrow(next.connect('friend-wanderer', silent))
		assert.closeTo(next.game.v[slot]?.z ?? 0, 55, 1)
	})

	it('reads no world whose clock is none', () => {
		for (const tick of [-1, 0.5]) {
			const lobby = newLobby(0)
			lobby.game.m.chronicle.tick = tick
			assert.isTrue(Option.isNone(readLobby(createTestLand, archive(lobby))))
		}
	})

	it('keeps the rest of the world when one body needs a fresh pose', () => {
		const lobby = newLobby(0)
		lobby.connect('friend-alpha', silent)
		lobby.hear(0, walking(1))
		lobby.connect('friend-bravo', silent)
		lobby.hear(1, walking(1))
		const a = Option.getOrThrow(lobby.game.m.fighter(0))
		const b = Option.getOrThrow(lobby.game.m.fighter(1))
		b.hp = 77
		a.place.y = Infinity
		const next = Option.getOrThrow(readLobby(createTestLand, archive(lobby)))
		next.connect('friend-alpha', silent)
		next.connect('friend-bravo', silent)
		for (const world of [lobby, next]) {
			world.game.step([])
			assert.strictEqual(world.game.v[0]?.y, 0)
			assert.strictEqual(world.game.v[1]?.hp, 77)
		}
	})

	it.effect(
		'allows only one live seat per connection and releases it on disconnect',
		Effect.fnUntraced(function* () {
			const service = yield* makeWorldLobby(newLobby(0))
			const client = {id: 4}
			const key = SeatKey.make('friend-00000001')
			const second = LobbyJoin.make({key: SeatKey.make('friend-00000002'), name: ''})
			const active = yield* Effect.forkChild(
				Stream.runDrain(service.join(LobbyJoin.make({key, name: ''}), client, ALONE))
			)
			yield* TestClock.adjust('100 millis')
			const denied = yield* service.join(second, client, ALONE).pipe(Stream.runHead, soon, Effect.exit)
			assert.strictEqual(denied._tag, 'Failure')
			yield* Fiber.interrupt(active)
			const early = yield* service.join(second, client, ALONE).pipe(Stream.runHead, soon, Effect.exit)
			assert.strictEqual(early._tag, 'Failure')
			yield* TestClock.adjust('1 second')
			const first = Option.getOrThrow(
				yield* soon(Stream.runHead(service.join(LobbyJoin.make({key, name: ''}), client, ALONE)))
			)
			assert.isTrue(Predicate.isTagged(first, 'Checkpoint'))
			if (Predicate.isTagged(first, 'Checkpoint')) assert.strictEqual(first.slot, 0)
			const afterLeave = yield* Effect.exit(service.input(LobbyInput.make({key, packet: new Uint8Array([99])})))
			assert.strictEqual(afterLeave._tag, 'Success')
		})
	)

	it.effect(
		'one browser holds two places and one network six, so nobody fills the world alone',
		Effect.fnUntraced(function* () {
			const service = yield* makeWorldLobby(newLobby(0))
			const count = MutableRef.make(0)
			// Enters and stays; whether they got in.
			const enter = Effect.fnUntraced(function* (who: CurrentGuest['Service']) {
				const id = MutableRef.incrementAndGet(count)
				const key = SeatKey.make(`friend-${String.padStart(`${id}`, 8, '0')}`)
				const inside = yield* service
					.join(LobbyJoin.make({key, name: ''}), {id}, who)
					.pipe(Stream.runDrain, Effect.forkScoped({startImmediately: true}))
				yield* TestClock.adjust('100 millis')
				return {inside, isIn: Predicate.isUndefined(inside.pollUnsafe())}
			})
			const tries = Effect.fnUntraced(function* (all: readonly CurrentGuest['Service'][]) {
				return Array.map(yield* Effect.forEach(all, enter, {concurrency: 1}), Struct.get('isIn'))
			})
			const lena = guest('b', 'home')
			const [first, second] = [yield* enter(lena), yield* enter(lena)]
			assert.deepStrictEqual([first.isIn, second.isIn, (yield* enter(lena)).isIn], [true, true, false])
			// A tab that closed keeps its place for a while, and theirs alone gives way to a new one.
			yield* Fiber.interrupt(first.inside)
			assert.deepStrictEqual(yield* tries([lena, lena]), [true, false])
			const family = Array.makeBy(5, index => guest(`c${index}`, 'home'))
			assert.deepStrictEqual(yield* tries(family), [true, true, true, true, false])
			// Next door, where the same provider's homes are counted together.
			const street = Array.makeBy(8, index => guest(`d${index}`, `home ${index % 2}`, 'home provider'))
			assert.deepStrictEqual(yield* tries(street), [true, true, true, true, true, true, false, false])
			assert.deepStrictEqual(yield* tries([guest('e', 'elsewhere')]), [true])
			assert.deepStrictEqual(yield* tries(Array.replicate({...ALONE, isAdmin: true}, 3)), [true, true, true])
		}, Effect.scoped)
	)

	it('never stalls a fast player when another player drops out for 250 ms', () => {
		const lobby = newLobby(0)
		const fast = new Friend(lobby, 'friend-fast', FAR)
		const slow = new Friend(lobby, 'friend-slow', FAR)
		forRange(0, 3 * HZ, tick => {
			lobby.pulse()
			fast.play()
			if (tick < HZ || tick >= HZ + 30) slow.play()
		})
		assert.strictEqual(lobby.game.m.tick, lobby.clock)
		assert.isAbove(fast.open.closed.m.tick, 3 * HZ - (DELAY + 2 * BLOCK))
		assert.strictEqual(fast.open.faults, 0)
	})

	it('keeps remote friends smooth across 40, 80 and 150 ms with jitter, loss and 250 ms gaps', () => {
		for (const rttMs of [40, 80, 150]) {
			const oneWay = Number.max(1, Number.round((rttMs * 0.5 * HZ) / 1000, 0))
			const lobby = newLobby(1)
			const viewer = new JitterPeer({key: `viewer-${rttMs}`, lobby, move: false, oneWay, seed: 1234 + rttMs})
			const runner = new JitterPeer({key: `runner-${rttMs}`, lobby, move: true, oneWay, seed: 2345 + rttMs})
			const stats = new Smooth()
			forRange(0, 5 * HZ, tick => {
				lobby.pulse()
				viewer.step(tick)
				runner.step(tick)
				if (tick < HZ || tick % 2 !== 0) return
				stats.see(viewer, runner.slot)
			})
			assert.isBelow(stats.maxOvershoot, 0.03)
			assert.strictEqual(stats.backward, 0)
			// A lost packet may hold him for one picture.
			assert.isAtMost(stats.freezes, 1)
			assert.strictEqual(Option.getOrThrow(viewer.phone).faults, 0)
		}
	})

	it('recovers from a 1.5 s page freeze immediately without disconnecting or jumping back', () => {
		for (const rttMs of [40, 80, 150, 300]) {
			const check = measureFreeze(rttMs)
			assert.isFalse(check.disconnected)
			assert.isAtLeast(check.minAfterZ, check.beforeZ - 0.01)
			assert.isAtLeast(check.answeredTick, 0)
			assert.isAtMost(check.answeredTick, 8)
			assert.strictEqual(check.refused, 0)
			// The dash he asked for as it woke begins once, in the same step here and there.
			assert.strictEqual(check.here.length, 1)
			assert.deepStrictEqual(check.here, check.there)
		}
	})

	it.each([0.1, 0.15, 0.2, 0.25, 0.3, 0.5, 0.8])(
		'begins a dash asked for right after a stall of %d s once, in the same step here and there',
		seconds => {
			for (const rttMs of [40, 80, 150, 300]) {
				const check = measureFreeze(rttMs, seconds)
				assert.strictEqual(check.here.length, 1)
				assert.deepStrictEqual(check.here, check.there)
			}
		}
	)

	it('keeps a friend pulled by a hook smooth on both screens at 40, 80 and 150 ms', () => {
		for (const rttMs of [40, 80, 150]) {
			const stats = measureHookPull(rttMs)
			assert.isTrue(stats.pulled)
			assert.isBelow(stats.pupMax, 0.03)
			assert.isBelow(stats.selfMax, 0.22)
			assert.strictEqual(stats.pullerFaults, 0)
			assert.strictEqual(stats.preyFaults, 0)
		}
	})

	it('sends no periodic full state to a healthy player, and still recovers immediately on divergence', () => {
		const lobby = newLobby(0)
		const state = {phone: Option.none<Phone>(), seeds: 0}
		const slot = Option.getOrThrow(
			lobby.connect('healthy-player', {
				departed: Function.constUndefined,
				end: Function.constUndefined,
				names: Function.constUndefined,
				seals: Function.constUndefined,
				seed: bytes => {
					state.seeds += 1
					const copy = Float64Array.from(bytes)
					if (Option.isNone(state.phone)) {
						state.phone = Option.some(new Phone(() => new Game(createTestLand()), 0, copy))
					} else {
						Option.getOrThrow(state.phone).realign(copy)
					}
				},
				send: bytes => {
					Option.map(state.phone, phone => {
						phone.receive(bytes)
					})
				}
			})
		)
		const input = new ActorInput()
		// 125 seconds of play: must receive only the initial checkpoint.
		for (const tick of Array.range(0, Number.decrement(125 * HZ))) {
			lobby.pulse()
			const phone = Option.getOrUndefined(state.phone)
			if (tick % 2 === 0 && Predicate.isNotUndefined(phone)) {
				phone.play(
					{clock: lobby.clock, estimate: lobby.clock + 6, heard: lobby.seats[slot]?.commands.heard ?? 0, woke: false},
					step => {
						input.clear()
						input.z = step % 120 < 60 ? 0.5 : -0.5
						input.steer(input.stick)
						return input
					},
					(_step, pkt) => {
						lobby.hear(slot, pkt)
					}
				)
			}
		}
		const phone = Option.getOrThrow(state.phone)
		assert.strictEqual(state.seeds, 1)
		assert.strictEqual(phone.faults, 0)
		// Perturb local state: the very next FRAME must catch it and lobby.again must restore truth.
		const local = Option.getOrThrow(phone.closed.m.fighter(slot))
		local.place.x += 1
		phone.closed.read()
		forRange(0, 20, () => {
			lobby.pulse()
		})
		assert.isAbove(phone.faults, 0)
		lobby.again(slot)
		forRange(0, BLOCK * 2, () => {
			lobby.pulse()
		})
		assert.strictEqual(state.seeds, 2)
		const truth = Option.getOrThrow(Array.get(lobby.game.v, slot))
		assert.closeTo(Option.getOrThrow(Array.get(phone.closed.v, slot)).x, truth.x, 1e-4)
	})

	it('shares the sky and wet footing with another seat and a restored lobby', () => {
		const lobby = newLobby(0)
		const copy = new Game(createTestLand())
		const admin = Option.getOrThrow(lobby.connect('friend-alpha', silent))
		const other = Option.getOrThrow(
			lobby.connect('friend-bravo', {
				...silent,
				seed: page => {
					assert.isTrue(copy.load(page))
				}
			})
		)
		lobby.admin(admin, AdminAction.cases.Weather.make({field: 'fog', value: 0.4}))
		lobby.admin(admin, AdminAction.cases.Weather.make({field: 'hour', value: 1}))
		lobby.admin(admin, AdminAction.cases.Weather.make({field: 'rain', value: 0.8}))
		lobby.admin(admin, AdminAction.cases.Weather.make({field: 'wind', value: 0.37}))
		assert.deepStrictEqual(copy.sky, {fog: 0.4, hour: 1, rain: 0.8, wind: 0.37})
		copy.step([])
		lobby.pulse()
		assert.strictEqual(Option.getOrThrow(copy.m.fighter(other)).wetness, 0.8)
		assert.strictEqual(Option.getOrThrow(lobby.game.m.fighter(other)).wetness, 0.8)
		const restored = Option.getOrThrow(readLobby(createTestLand, archive(lobby)))
		assert.deepStrictEqual(restored.game.sky, copy.sky)
	})

	it('assigns clean unique player names, broadcasts live renames, and never archives guest names', () => {
		const lobby = newLobby(0)
		const heard = {
			a: Array.empty<{readonly name: string; readonly slot: number}>(),
			b: Array.empty<{readonly name: string; readonly slot: number}>()
		}
		const lineA: Line = {
			...silent,
			names: list => {
				heard.a = Array.fromIterable(list)
			}
		}
		const lineB: Line = {
			...silent,
			names: list => {
				heard.b = Array.fromIterable(list)
			}
		}
		const slotA = Option.getOrThrow(lobby.connect('friend-alpha', lineA, ''))
		const slotB = Option.getOrThrow(lobby.connect('friend-bravo', lineB, 'alex'))
		forRange(0, BLOCK * 2, () => {
			lobby.pulse()
		})
		const nameA = lobby.seats[slotA]?.name ?? ''
		const nameB = lobby.seats[slotB]?.name ?? ''
		assert.isTrue(String.isNonEmpty(nameA))
		assert.strictEqual(nameB, 'ALEX')
		assert.notStrictEqual(nameA, nameB)
		assert.deepStrictEqual(heard.a, [
			LobbyVisitor.make({name: nameA, slot: slotA, visit: 1}),
			LobbyVisitor.make({name: 'ALEX', slot: slotB, visit: 2})
		])
		// Duplicate custom name gets suffixed; rejected profanity keeps the player's current name.
		assert.strictEqual(lobby.rename(slotA, 'alex'), 'ALEX2')
		assert.strictEqual(lobby.rename(slotA, 'fuck'), 'ALEX2')
		forRange(0, BLOCK * 2, () => {
			lobby.pulse()
		})
		assert.deepStrictEqual(heard.b, [
			LobbyVisitor.make({name: 'ALEX2', slot: slotA, visit: 1}),
			LobbyVisitor.make({name: 'ALEX', slot: slotB, visit: 2})
		])
		// Archiving the world never persists guest names on the server.
		lobby.hear(slotA, walking(Number.increment(lobby.clock)))
		lobby.hear(slotB, walking(Number.increment(lobby.clock)))
		const raw = archive(lobby)
		assert.isFalse(String.includes(Buffer.from(raw).toString('latin1'), 'ALEX'))
		const restored = Option.getOrThrow(readLobby(createTestLand, raw))
		assert.strictEqual(restored.seats[slotA]?.name, '')
		assert.strictEqual(restored.seats[slotB]?.name, '')
	})

	it.each(['ASH REED', 'ALEX'])('keeps the name that stands in for %s across reconnects', wanted => {
		const lobby = newLobby(0)
		const owner = Option.getOrThrow(lobby.connect('friend-alpha', silent, wanted))
		assert.strictEqual(lobby.seats[owner]?.name, wanted)
		const slot = Option.getOrThrow(lobby.connect('friend-bravo', silent, wanted))
		const standIn = lobby.seats[slot]?.name ?? ''
		assert.notStrictEqual(standIn, wanted)
		function returns() {
			lobby.disconnect(slot, silent, {lost: true})
			forRange(0, BLOCK * 3, () => {
				lobby.pulse()
			})
			assert.deepStrictEqual(lobby.connect('friend-bravo', silent, wanted), Option.some(slot))
			return lobby.seats[slot]?.name
		}
		// Before it has played its seat is given up in between, and after that it is kept.
		assert.strictEqual(returns(), standIn)
		assert.strictEqual(returns(), standIn)
		lobby.seats[slot]?.playedAt(lobby.clock)
		assert.strictEqual(returns(), standIn)
		// The lease ends, somebody else has the seat, and only what it was is remembered.
		lobby.disconnect(slot, silent, {lost: true})
		lobby.wake(21 * HZ)
		assert.deepStrictEqual(lobby.connect('friend-charlie', silent, 'GULL'), Option.some(slot))
		const back = Option.getOrThrow(lobby.connect('friend-bravo', silent, wanted))
		assert.strictEqual(lobby.seats[back]?.name, standIn)
		// Free again, the name it asked for is its own.
		lobby.rename(owner, 'HERON')
		lobby.disconnect(back, silent, {lost: true})
		lobby.connect('friend-bravo', silent, wanted)
		assert.strictEqual(lobby.seats[back]?.name, wanted)
	})

	it.effect(
		'propagates admin flag in Checkpoint and gates lobby.admin server-side',
		Effect.fnUntraced(function* () {
			const lobby = newLobby(0)
			const service = yield* makeWorldLobby(lobby)
			const guestKey = SeatKey.make('guest-00000001')
			const adminKey = SeatKey.make('admin-00000001')
			const adminCaller = {...ALONE, isAdmin: true}

			const guestFirst = Option.getOrThrow(
				yield* soon(Stream.runHead(service.join(LobbyJoin.make({key: guestKey, name: ''}), {id: 10}, ALONE)))
			)
			assert.isTrue(Predicate.isTagged(guestFirst, 'Checkpoint'))
			if (Predicate.isTagged(guestFirst, 'Checkpoint')) assert.isFalse(guestFirst.admin)

			const adminFirst = Option.getOrThrow(
				yield* soon(Stream.runHead(service.join(LobbyJoin.make({key: adminKey, name: ''}), {id: 11}, adminCaller)))
			)
			assert.isTrue(Predicate.isTagged(adminFirst, 'Checkpoint'))
			if (Predicate.isTagged(adminFirst, 'Checkpoint')) assert.isTrue(adminFirst.admin)

			// Keep both seats connected while testing admin RPC gating.
			const guestSocket = {id: 12}
			const adminSocket = {id: 13}
			const guestFiber = yield* Effect.forkChild(
				Stream.runDrain(service.join(LobbyJoin.make({key: guestKey, name: ''}), guestSocket, ALONE))
			)
			const adminFiber = yield* Effect.forkChild(
				Stream.runDrain(service.join(LobbyJoin.make({key: adminKey, name: ''}), adminSocket, adminCaller))
			)
			yield* Effect.yieldNow
			yield* TestClock.adjust('100 millis')

			const visit = Option.getOrThrow(Array.findFirst(lobby.seats, seat => seat.key === adminKey)).visit
			assert.strictEqual(yield* service.meet(guestKey, adminSocket, visit), 'offline')
			assert.strictEqual(yield* service.meet(guestKey, guestSocket, visit), 'arrived')

			// Non-admin caller is rejected server-side with ADMIN_ONLY.
			const denied = yield* Effect.flip(
				service.admin(
					LobbyAdmin.make({action: AdminAction.cases.Spawn.make({kind: 'first'}), key: guestKey}),
					guestSocket,
					ALONE
				)
			)
			assert.strictEqual(denied.message, ADMIN_ONLY)
			const weather = yield* Effect.flip(
				service.admin(
					LobbyAdmin.make({action: AdminAction.cases.Weather.make({field: 'rain', value: 1}), key: guestKey}),
					guestSocket,
					ALONE
				)
			)
			assert.strictEqual(weather.message, ADMIN_ONLY)
			assert.strictEqual(lobby.game.sky.rain, 0)

			// Admin caller can spawn enemy, set stance, toggle no-death and clear.
			yield* service.admin(
				LobbyAdmin.make({action: AdminAction.cases.Spawn.make({kind: 'first'}), key: adminKey}),
				adminSocket,
				adminCaller
			)
			assert.strictEqual(lobby.game.m.on[FRIENDS], 1)

			yield* service.admin(
				LobbyAdmin.make({action: AdminAction.cases.Stance.make({manner: 'still'}), key: adminKey}),
				adminSocket,
				adminCaller
			)
			assert.strictEqual(lobby.game.m.manner, 'still')

			const adminSlot = Option.getOrThrow(Array.findFirstIndex(lobby.seats, seat => seat.key === adminKey))
			const admin = Option.getOrThrow(lobby.game.m.fighter(adminSlot))
			const foe = Option.getOrThrow(lobby.game.m.fighter(FRIENDS))
			admin.spend(20)
			foe.spend(10)
			yield* service.admin(
				LobbyAdmin.make({action: AdminAction.cases.NoDeath.make({on: true}), key: adminKey}),
				adminSocket,
				adminCaller
			)
			assert.strictEqual(admin.hp, admin.full)
			assert.strictEqual(foe.hp, foe.full - 10)
			assert.isAbove(admin.least, 0)

			// Checkpoint save/load preserves manner and undying.
			const saved = new Float64Array(lobby.game.size)
			lobby.game.save(saved)
			const copy = new Game(createTestLand())
			assert.isTrue(copy.load(saved))
			assert.strictEqual(copy.m.manner, 'still')
			assert.isTrue(Option.exists(copy.m.fighter(adminSlot), me => me.least > 0))

			yield* service.admin(
				LobbyAdmin.make({action: AdminAction.cases.Clear.make({}), key: adminKey}),
				adminSocket,
				adminCaller
			)
			assert.strictEqual(lobby.game.m.on[FRIENDS], 0)

			yield* Fiber.interrupt(guestFiber)
			yield* Fiber.interrupt(adminFiber)
		})
	)

	it('opens a boss fight from Dev, turns it, and keeps its defeat for a restored world', () => {
		const country = new Country(Function.constant(1))
		function makeLand() {
			return country.land(createTestLand())
		}
		const lobby = new Lobby(new Game(makeLand()), new Game(makeLand()))
		const told = {seals: Array.empty<number>()}
		const admin = Option.getOrThrow(
			lobby.connect('dev-admin', {
				...silent,
				seals: keys => {
					told.seals = Array.fromIterable(keys)
				}
			})
		)
		lobby.admin(admin, AdminAction.cases.Spawn.make({kind: 'stalker'}))
		const foe = Option.getOrThrow(lobby.game.m.fighter(FRIENDS))
		const fight = Option.getOrThrow(Option.fromUndefinedOr(lobby.game.m.ground(FRIENDS)))
		assert.isTrue(Option.isSome(fight.arena))
		// A visitor who hasn't touched a stick yet is already playing.
		const visitor = Option.getOrThrow(lobby.connect('visitor', silent))
		lobby.admin(visitor, AdminAction.cases.Spawn.make({kind: 'stalker'}))
		const before = Option.getOrThrow(lobby.game.m.fighter(visitor)).place.x
		lobby.disconnect(visitor, silent, {lost: true})
		const back = Option.getOrThrow(lobby.connect('visitor', silent))
		assert.strictEqual(Option.getOrThrow(lobby.game.m.fighter(back)).place.x, before)
		assert.strictEqual(Option.getOrThrow(lobby.game.m.fighter(FRIENDS)), foe)
		lobby.admin(admin, AdminAction.cases.Turn.make({half: 'second', kind: 'stalker'}))
		assert.isBelow(foe.hp, foe.full / 2)
		lobby.admin(admin, AdminAction.cases.Turn.make({half: 'first', kind: 'stalker'}))
		const again = Option.getOrThrow(lobby.game.m.fighter(FRIENDS))
		assert.strictEqual(again.hp, again.full)

		again.hp = 0
		again.dead = true
		forRange(0, BLOCK * 2, () => {
			lobby.pulse()
		})
		assert.deepStrictEqual(told.seals, [fight.key])
		const restored = Option.getOrThrow(readLobby(makeLand, archive(lobby)))
		assert.deepStrictEqual(restored.game.seals(), [fight.key])
	})

	it('syncs shrine clears to distant friends, persists them in world archives, and validates shrine travel', () => {
		const country = new Country(Function.constant(1))
		const shrine = findDistrictSite(country, {shrine: true})
		const town = findDistrictSite(country, {shrine: false})
		function makeLand() {
			return country.land(createTestLand())
		}
		const lobby = new Lobby(new Game(makeLand()), new Game(makeLand()))

		const explorer = Option.getOrThrow(lobby.connect('explorer', silent))
		const remote = {phone: Option.none<Phone>(), seals: Array.empty<number>()}
		const friend = Option.getOrThrow(
			lobby.connect('distant-friend', {
				...silent,
				seals: keys => {
					remote.seals = Array.fromIterable(keys)
					Option.map(remote.phone, phone => {
						phone.closed.syncSeals(keys)
						phone.live.syncSeals(keys)
					})
				},
				seed: page => {
					const copy = Float64Array.from(page)
					if (Option.isNone(remote.phone)) {
						remote.phone = Option.some(new Phone(() => new Game(makeLand()), friend, copy))
					} else {
						Option.getOrThrow(remote.phone).realign(copy)
					}
				},
				send: bytes => {
					Option.map(remote.phone, phone => {
						phone.receive(bytes)
					})
				}
			})
		)

		// Put the two friends far beyond the 130 m sight horizon and deliver initial checkpoints first.
		lobby.game.m.relocate(friend, {
			x: shrine.x + 600,
			y: lobby.game.land.floor(shrine.x + 600, shrine.z, 99),
			yaw: 0,
			z: shrine.z
		})
		lobby.game.m.relocate(explorer, {
			x: shrine.x,
			y: lobby.game.land.floor(shrine.x, shrine.z + 8, shrine.y + 4),
			yaw: 0,
			z: shrine.z + 8
		})
		lobby.game.read()
		forRange(0, BLOCK, () => {
			lobby.pulse()
		})
		const remotePhone = Option.getOrThrow(remote.phone)
		assert.isFalse(remotePhone.closed.cleared(shrine.key))
		assert.isFalse(remotePhone.closed.v[explorer]?.on)

		// Uncleared shrine and non-shrine travel are rejected before clear.
		assert.strictEqual(lobby.travel(friend, shrine.key), 'gone')
		assert.strictEqual(lobby.travel(friend, town.key), 'gone')

		// Explorer reaches the altar: clears authoritatively and broadcasts seals to the distant friend.
		lobby.game.m.relocate(explorer, {x: shrine.x, y: shrine.y + 0.83, yaw: 0, z: shrine.z})
		lobby.game.read()
		forRange(0, BLOCK, () => {
			lobby.pulse()
		})
		assert.isTrue(lobby.game.cleared(shrine.key))
		assert.deepStrictEqual(remote.seals, [shrine.key])
		assert.isTrue(remotePhone.closed.cleared(shrine.key))
		assert.isTrue(remotePhone.live.cleared(shrine.key))
		assert.strictEqual(remotePhone.faults, 0)

		// Travel succeeds for the cleared shrine without healing and syncs both views.
		Option.getOrThrow(lobby.game.m.fighter(friend)).hp = 61
		assert.strictEqual(lobby.travel(friend, shrine.key), 'arrived')
		assert.strictEqual(Option.getOrThrow(lobby.game.m.fighter(friend)).hp, 61)
		const landed = Option.getOrThrow(Array.get(lobby.game.v, friend))
		assert.isAtMost(Math.hypot(landed.x - shrine.x, landed.z - shrine.z), 16)
		assert.isTrue(Option.getOrThrow(Array.get(remotePhone.closed.v, explorer)).on)

		// Server checkpoint archive preserves cleared shrines across restarts.
		const restored = Option.getOrThrow(readLobby(makeLand, archive(lobby)))
		assert.isTrue(restored.game.cleared(shrine.key))
		assert.deepStrictEqual(restored.game.seals(), [shrine.key])
	})

	it.effect(
		'gates lobby.travel by socket ownership and cleared shrine state',
		Effect.fnUntraced(function* () {
			const country = new Country(Function.constant(1))
			const shrine = findDistrictSite(country, {shrine: true})
			function makeLand() {
				return country.land(createTestLand())
			}
			const lobby = new Lobby(new Game(makeLand()), new Game(makeLand()))
			const service = yield* makeWorldLobby(lobby)
			const key = SeatKey.make('traveller-00001')
			const socket = {id: 21}
			const wrongSocket = {id: 22}
			const fiber = yield* Effect.forkChild(
				Stream.runDrain(service.join(LobbyJoin.make({key, name: ''}), socket, ALONE))
			)
			yield* Effect.yieldNow
			yield* TestClock.adjust('100 millis')

			assert.strictEqual(yield* service.travel(key, wrongSocket, shrine.key), 'offline')
			assert.strictEqual(yield* service.travel(key, socket, shrine.key), 'gone')
			lobby.game.syncSeals([shrine.key])
			assert.strictEqual(yield* service.travel(key, socket, shrine.key), 'arrived')
			yield* Fiber.interrupt(fiber)
		})
	)
})
