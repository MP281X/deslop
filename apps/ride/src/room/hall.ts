// One fight on the server: the same rules as on the machines, for 1 to 8 players.
// People move at once on their own machine; cuts and dodges they see succeed stay successes within the lookback limit.
// The boss and what breaks belong to the server, and reach everybody early enough that 150 ms of delay is still fair.
import {
	Array,
	Deferred,
	Effect,
	Function,
	MutableHashSet,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Queue,
	Struct,
	pipe
} from 'effect'

import {BASE_FIGHTERS, Deed, Moved, News, PLACES, RideError, TODAY, Welcome, changed} from './contract.ts'
import type {Change, ChangedNews, Choice, FightState, Join, Key, Move, Place} from './contract.ts'
import {
	applyFight,
	applyFighter,
	asPlace,
	packBall,
	packBoss,
	packChain,
	packFight,
	packFighter,
	packFoes,
	packItems,
	packStubs,
	packTiles
} from './sync.ts'

import {bossById} from '#bosses/list.ts'
import {enemyById} from '#enemies/list.ts'
import {placeById} from '#places/list.ts'
import {syncFriendBrains} from '#rules/brain.ts'
import type {Brain} from '#rules/brain.ts'
import {clamp, fx, fz, hyp2, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {MOVES} from '#rules/moves.ts'
import {FINISH, GUARD, IDLE_INPUT, STEP, Sim, SimNotice} from '#rules/sim.ts'
import type {Doorman, Fighter} from '#rules/sim.ts'

// Longer than this nobody asked, so nobody fought.
const PAUSE = 10
// Seconds without a message before a seat is given back to the computer.
const LOST = 6
// How far back the server looks to honor a cut or dodge that succeeded on a player's screen.
const MAX_LOOKBACK = 0.35
// Grace window before finalizing a boss hit against a human whose move is still in flight.
const HIT_GRACE = 0.28
// A menu change begins so many seconds after it was made.
const SOON = 0.35
// How many moves wait unanswered so urgent events (boss wind-up, parries, breaks) wake everybody at once.
const WAITING = 2
// Answer at once if a client has been quiet this long.
const PATIENT = 0.16
// How much news a phone may miss and still hear without a full Welcome.
const LOG = 96

export type Line = Queue.Queue<Welcome>
export type Asked = {readonly answer: Deferred.Deferred<Moved, RideError>; readonly move: Move}
type Waiting = Asked & {readonly since: number}

type BossHistoryEntry = {
	readonly blowId: number
	readonly face: number
	readonly how: string
	readonly open: number
	readonly s: string
	readonly time: number
	readonly x: number
	readonly y: number
	readonly z: number
}

type PendingHit = {
	readonly at: Vec3
	readonly blowId: number
	readonly deadline: number
	readonly fromX: number
	readonly fromZ: number
	readonly k: number
	readonly place: Place
}

const LONGEST_SILENT = Order.mapInput(Order.Number, (seat: Seat) => seat.silent)

class Seat {
	readonly place: Place
	isTaken = false
	key: Option.Option<typeof Key.Type> = Option.none()
	line: Option.Option<Line> = Option.none()
	asked: readonly Waiting[] = []
	last = 0
	silent = 0
	told = 0
	welcomed = 0
	count = 0
	lastClientSeconds = 0

	constructor(place: Place) {
		this.place = place
	}

	has(key: typeof Key.Type) {
		return Option.contains(this.key, key)
	}

	isOf(join: Join) {
		return Option.exists(this.key, key => Array.contains(join.keys, key))
	}

	give(join: Join, line: Line) {
		this.count = this.isOf(join) ? Number.min(this.count, join.count) : 0
		this.isTaken = true
		this.asked = []
		this.silent = 0
		this.key = Option.some(Array.headNonEmpty(join.keys))
		this.line = Option.some(line)
	}

	leave(line: Line) {
		this.line = Option.filter(this.line, own => own !== line)
	}

	welcome(welcome: Welcome) {
		this.told = welcome.fight.heard
		this.welcomed = welcome.fight.heard
		Option.map(this.line, line => Queue.offerUnsafe(line, welcome))
	}

	heardMove(clientSeconds: number) {
		this.silent = 0
		this.lastClientSeconds = clientSeconds
	}

	markTold(heard: number) {
		this.told = heard
	}

	advanceSilent(dt: number) {
		if (!this.isTaken) return false
		this.silent += dt
		if (this.silent <= LOST) return false
		this.free()
		return true
	}

	wait(asked: Waiting) {
		const isLate = asked.since - this.last > PATIENT
		this.last = asked.since
		this.asked = [...this.asked, asked]
		return isLate
	}

	next(others: number) {
		const first = this.asked.length > others ? Array.head(this.asked) : Option.none()
		if (Option.isSome(first)) this.asked = Array.drop(this.asked, 1)
		return first
	}

	free() {
		this.isTaken = false
		this.line = Option.none()
		this.asked = []
		this.silent = 0
	}

	counts(count: number) {
		if (count <= this.count) return false
		this.count = count
		return true
	}
}

export class Hall {
	readonly run: typeof Join.Type.fight.run
	readonly sim: Sim
	private readonly seats: readonly Seat[]
	private brains: readonly Option.Option<Brain>[] = Array.makeBy(PLACES.length, Option.none)
	private choice: Choice = TODAY
	private coming: readonly ChangedNews[] = []
	private heard = 0
	private seed: number
	private log: readonly News[] = []
	private began = 0
	private isChanged = false
	private history: readonly BossHistoryEntry[] = []
	private historyAcc = 0
	private pendingHits: readonly PendingHit[] = []
	private answeredBlows = MutableHashSet.empty<string>()
	private urgent = false

	constructor(join: Join, now: number) {
		this.run = join.fight.run
		this.seed = join.fight.seed
		this.choice = join.fight.choice
		this.seats = Array.map(PLACES, place => new Seat(place))
		this.sim = new Sim({
			boss: bossById(this.choice.one.boss),
			enemy: enemyById('shade'),
			friends: Number.round(this.choice.sliders.friends, 0),
			place: placeById(this.choice.one.place),
			seed: this.seed
		})
		this.sim.authority = 'server'
		this.sim.onBlowCheck = Option.some((boss, person, at, isRing) => this.deferHumanHit(boss, person, at, {isRing}))
		this.resume(join.fight, now)
		this.syncRoster()
	}

	private deferHumanHit(boss: Doorman, person: Fighter, at: Vec3, options: {readonly isRing: boolean}) {
		const place = asPlace(person.id)
		const seat = this.seats[place]
		if (Predicate.isUndefined(seat) || !seat.isTaken) return false
		if (MutableHashSet.has(this.answeredBlows, `${place}:${boss.blowId}`)) return true
		const hasArc = Option.exists(boss.b, spec => Predicate.isNotUndefined(spec.arc))
		const k = Option.getOrElse(boss.k, Function.constant('slam' as const))
		const fromX = options.isRing || hasArc ? boss.x : boss.x - fx(boss.yaw) * 2
		const fromZ = options.isRing || hasArc ? boss.z : boss.z - fz(boss.yaw) * 2
		if (!Array.some(this.pendingHits, hit => hit.place === place && hit.blowId === boss.blowId)) {
			this.pendingHits = [
				...this.pendingHits,
				{at, blowId: boss.blowId, deadline: this.sim.time + HIT_GRACE, fromX, fromZ, k: k === 'slide' ? 1.3 : 1, place}
			]
		}
		return true
	}

	private resume(fight: FightState, now: number) {
		this.choice = fight.choice
		this.coming = fight.coming
		this.heard = fight.heard
		this.seed = fight.seed
		applyFight(this.sim, fight)
		this.began = now - this.sim.time
		this.log = []
		this.history = []
		this.pendingHits = []
		this.answeredBlows = MutableHashSet.empty<string>()
	}

	private get peoplePlaces() {
		return Array.flatMap(this.seats, s => (s.isTaken ? [s.place] : []))
	}

	private syncRoster() {
		const humans = this.peoplePlaces
		const highest = Array.isReadonlyArrayNonEmpty(humans) ? Number.increment(Array.max(humans, Order.Number)) : 1
		const minCount = Number.max(Number.increment(Number.round(this.choice.sliders.friends, 0)), BASE_FIGHTERS)
		this.sim.ensureCount(humans.length >= minCount ? highest : Number.max(minCount, highest))
		for (const p of this.sim.people) {
			p.setPower(this.seats[p.id]?.isTaken === true ? 1 : 0.2)
		}
		this.brains = syncFriendBrains(this.sim, this.brains, p => this.seats[p.id]?.isTaken === true)
		const firstHuman = humans[0]
		if (Predicate.isNotUndefined(firstHuman)) {
			const fighter = this.sim.people[firstHuman]
			if (Predicate.isNotUndefined(fighter)) this.sim.me = fighter
		}
		this.sim.setEqual({equal: humans.length >= 2})
	}

	isLeft(now: number, seconds: number) {
		return now - this.began - this.sim.time > seconds && Array.every(this.seats, seat => Option.isNone(seat.line))
	}

	suits(join: Join) {
		return Option.match(this.free(join), {
			onNone: Function.constant(0),
			onSome: seat => {
				if (seat.isOf(join)) return 4
				if (this.run === join.fight.run) return 3
				return Array.some(this.seats, one => Option.isSome(one.line)) ? 2 : 1
			}
		})
	}

	private free(join: Join) {
		const open = Array.filter(this.seats, seat => !seat.isTaken)
		const left = Array.filter(this.seats, seat => Option.isNone(seat.line))
		return pipe(
			join.keys,
			Array.findFirst(key => Array.findFirst(this.seats, seat => seat.has(key))),
			Option.orElse(() => Array.findFirst(open, seat => seat.place === join.place)),
			Option.orElse(() => Array.head(open)),
			Option.orElse(() => (Array.isArrayNonEmpty(left) ? Option.some(Array.max(left, LONGEST_SILENT)) : Option.none()))
		)
	}

	enter(join: Join, now: number, line: Line) {
		this.until(now)
		const isSame = join.fight.run === this.run
		const isNewer = isSame && !this.isChanged && join.fight.heard > this.heard
		if (isNewer) this.resume(join.fight, now)
		return Option.map(this.free(join), seat => {
			seat.give(join, line)
			this.syncRoster()
			const fighter = this.sim.people[seat.place]
			if (Predicate.isNotUndefined(fighter)) {
				if (isSame && join.isLive) {
					applyFighter(fighter, join.mark)
				} else {
					const home = this.sim.o.place.homes[seat.place] ?? [0, 7]
					fighter.resetAt(home[0], this.sim.groundAt(home[0], home[1]), home[1])
				}
			}
			this.tick(STEP)
			for (const one of isNewer ? this.seats : [seat]) {
				if (Option.isSome(one.line)) this.sendWelcome(one)
			}
		})
	}

	private sendWelcome(seat: Seat) {
		seat.welcome(
			Welcome.make({
				fight: packFight(this.sim, {
					choice: this.choice,
					coming: this.coming,
					heard: this.heard,
					run: this.run,
					seed: this.seed
				}),
				fighters: Array.map(this.sim.people, packFighter),
				people: this.peoplePlaces,
				place: seat.place
			})
		)
	}

	leave(line: Line) {
		for (const seat of this.seats) seat.leave(line)
	}

	hear(line: Line, asked: Asked, now: number) {
		pipe(
			this.seats,
			Array.findFirst(seat => Option.contains(seat.line, line)),
			Option.match({
				onNone: () => {
					Deferred.doneUnsafe(asked.answer, Effect.fail(RideError.make({message: 'Join a game first'})))
				},
				onSome: seat => {
					this.follows(seat, asked, now)
				}
			})
		)
	}

	private follows(seat: Seat, asked: Asked, now: number) {
		const heardBefore: number = this.heard
		this.until(now)
		seat.heardMove(asked.move.seconds)
		const fighter = this.sim.people[seat.place]
		const movedUrgently = Predicate.isNotUndefined(fighter) && fighter.applyHumanMark(asked.move.mark)
		for (const told of asked.move.deeds) {
			if (seat.counts(told.count) && Predicate.isNotUndefined(fighter)) {
				this.judge(told.deed, fighter, seat.place)
			}
		}
		const isLate = seat.wait({...asked, since: now})
		const isNews = this.heard > heardBefore || this.urgent
		this.urgent = false
		if (movedUrgently || isNews) this.wakeOthers(seat, isNews ? 0 : 1, now)
		this.answer(seat, isLate || seat.told < this.heard ? 0 : WAITING, now)
	}

	private wakeOthers(by: Seat, spare: number, now: number) {
		for (const seat of this.seats) if (seat !== by) this.answer(seat, spare, now)
	}

	private wakeAll(now: number) {
		for (const seat of this.seats) this.answer(seat, 0, now)
	}

	private answer(seat: Seat, others: number, now: number) {
		Option.map(seat.next(others), asked => {
			const missing = this.heard - Number.max(asked.move.heard, seat.welcomed)
			if (missing > this.log.length) this.sendWelcome(seat)
			seat.markTold(this.heard)
			const moved = Moved.make({
				ball: packBall(this.sim.ball),
				boss: packBoss(this.sim.boss, this.sim.lesson),
				chain: packChain(this.sim),
				count: seat.count,
				fighters: Array.map(this.sim.people, packFighter),
				foes: packFoes(this.sim.foes),
				heard: this.heard,
				items: packItems(this.sim),
				lost: this.sim.lost,
				news: Array.takeRight(this.log, Number.max(0, missing)),
				people: this.peoplePlaces,
				seconds: this.sim.time,
				stubs: packStubs(this.sim),
				tiles: packTiles(this.sim),
				waited: now - asked.since,
				won: this.sim.won
			})
			Deferred.doneUnsafe(asked.answer, Effect.succeed(moved))
		})
	}

	private announce(news: News) {
		this.heard = Number.increment(this.heard)
		this.log = Array.takeRight([...this.log, news], LOG)
		this.urgent = true
	}

	private bossAt(clientTime: number) {
		const target = clamp(clientTime, this.sim.time - MAX_LOOKBACK, this.sim.time)
		return Array.reduce(this.history, {best: Option.none<BossHistoryEntry>(), diff: 1e9}, (acc, entry) => {
			const diff = Math.abs(entry.time - target)
			return diff < acc.diff ? {best: Option.some(entry), diff} : acc
		}).best
	}

	private judge(deed: Deed, by: Fighter, place: Place) {
		Deed.match(deed, {
			Answer: answer => {
				this.handleAnswer(by, place, answer)
			},
			Bounce: bounce => {
				by.link(bounce.k, bounce.at)
			},
			Cash: () => {
				if (this.sim.chain.cuts > 0) this.sim.cash(by)
			},
			Changed: change => {
				this.planChange(change.change)
			},
			Cut: cutDeed => {
				this.handleCut(by, place, cutDeed)
			},
			Pass: pass => {
				this.handlePass(by, place, pass)
			},
			Pull: pull => {
				const target = this.sim.people[pull.target]
				if (Predicate.isNotUndefined(target) && by.pull(0, {target})) {
					this.announce(News.cases.Pull.make({by: place, target: pull.target}))
				}
			},
			Take: take => {
				this.sim.take(by, hyp2(take.stickX, take.stickZ), take.want)
				this.announce(News.cases.Take.make({place, weapon: by.weapon}))
			}
		})
	}

	private handleCut(by: Fighter, place: Place, deed: typeof Deed.cases.Cut.Type) {
		if (deed.target === 'down') {
			this.handleCutDown(by, deed)
			return
		}
		if (deed.target === 'foe') {
			this.handleCutFoe(by, place, deed)
			return
		}
		if (deed.target === 'friend') {
			this.handleCutFriend(by, deed)
			return
		}
		this.handleCutBoss(by, place, deed)
	}

	private handleCutDown(by: Fighter, deed: typeof Deed.cases.Cut.Type) {
		const target = this.sim.people[deed.targetId]
		if (Predicate.isUndefined(target) || target === by || target.s !== 'down') return
		if (target.addRaise()) {
			target.stand()
			this.announce(News.cases.Raised.make({place: asPlace(target.id), returned: false}))
		}
	}

	private handleCutFoe(by: Fighter, place: Place, deed: typeof Deed.cases.Cut.Type) {
		pipe(
			this.sim.foes,
			Array.findFirst(f => f.id === deed.targetId),
			Option.map(f => {
				if (f.s === 'down') return
				f.struck(by, deed.at)
				if (deed.isAir) by.link(`foe${f.id}`, deed.at)
				this.announce(
					News.cases.Hit.make({
						at: deed.at,
						back: false,
						dir: deed.dir,
						isAir: deed.isAir,
						n: 30,
						part: 'foe',
						place,
						target: 'foe',
						targetId: f.id,
						weight: deed.weight
					})
				)
			})
		)
	}

	private handleCutFriend(by: Fighter, deed: typeof Deed.cases.Cut.Type) {
		const other = this.sim.people[deed.targetId]
		if (Predicate.isUndefined(other) || other === by || other.s === 'down' || other.inv > 0 || other.bump > 0) return
		const a = Math.atan2(other.x - by.x, other.z - by.z)
		other.nudge(by, a, deed.at, clamp(MOVES[deed.k].dmg / 40, 0.8, 1.5))
		this.announce(
			News.cases.Hurt.make({
				at: deed.at,
				down: other.pieces <= 0,
				fromX: by.x,
				fromZ: by.z,
				k: 1,
				nudge: true,
				place: asPlace(other.id)
			})
		)
	}

	// Boss cut with lookback validation: anything not covered by the door is cuttable anytime, and knee finishes stay valid within MAX_LOOKBACK.
	private handleCutBoss(by: Fighter, place: Place, deed: typeof Deed.cases.Cut.Type) {
		if (!this.sim.boss.alive || this.sim.boss.s === 'turn') return
		const past = this.bossAt(deed.time)
		const refX = Option.match(past, {onNone: () => this.sim.boss.x, onSome: Struct.get('x')})
		const refZ = Option.match(past, {onNone: () => this.sim.boss.z, onSome: Struct.get('z')})
		if (hyp2(by.x - refX, by.z - refZ) > 7.5) return
		if (
			!this.sim.boss.soft(deed.part) &&
			!Option.exists(past, entry => deed.part !== 'door' && entry.s !== 'turn' && entry.s !== 'wait')
		) {
			this.sim.boss.react('door', deed.dir, 0.12)
			this.announce(News.cases.Clang.make({at: deed.at, dir: deed.dir, part: deed.part, place}))
			this.sim.boss.counterClang(by)
			return
		}
		this.applyValidatedBossCut(by, place, deed, past)
	}

	private applyValidatedBossCut(
		by: Fighter,
		place: Place,
		deed: typeof Deed.cases.Cut.Type,
		past: Option.Option<BossHistoryEntry>
	) {
		const back =
			this.sim.boss.alive &&
			Math.abs(wrap(Math.atan2(by.x - this.sim.boss.x, by.z - this.sim.boss.z) - this.sim.boss.yaw)) > 2.2
		this.sim.boss.recordHitFrom(by)
		if (
			((this.sim.boss.s === 'reel' && this.sim.boss.how === 'knee') ||
				Option.exists(past, entry => entry.s === 'reel' && entry.how === 'knee')) &&
			this.sim.boss.how !== 'fin'
		) {
			this.sim.boss.finish(by, deed.at)
			this.announceBossHit(place, deed, {back, isAir: deed.isAir, n: FINISH, weight: 1})
			return
		}
		this.sim.boss.consumeReelHit()
		if (!deed.isAir && deed.k !== 'rise') {
			this.applyValidatedGroundCut(by, place, deed, {back})
			return
		}
		this.applyValidatedAirCut(by, place, deed, {back})
	}

	private applyValidatedGroundCut(
		by: Fighter,
		place: Place,
		deed: typeof Deed.cases.Cut.Type,
		options: {readonly back: boolean}
	) {
		this.sim.boss.react(deed.part, deed.dir, 0.35 + deed.weight * 0.6)
		const raw = MOVES[deed.k].dmg * by.aimed * by.w.dmg * (this.sim.boss.open > 0 ? 1.5 : 1) * (options.back ? 1.25 : 1)
		this.sim.boss.wear((deed.k === 'l3' ? GUARD.big : GUARD.light) * by.aimed * Math.sqrt(by.power), deed.at)
		this.sim.boss.take(raw * by.power, by)
		this.announceBossHit(place, deed, {back: options.back, isAir: false, n: Number.round(raw, 0), weight: deed.weight})
	}

	private applyValidatedAirCut(
		by: Fighter,
		place: Place,
		deed: typeof Deed.cases.Cut.Type,
		options: {readonly back: boolean}
	) {
		this.sim.recordChainCut(deed.dir, deed.part)
		this.sim.boss.react(deed.part, deed.dir, 0.5 + deed.weight * 0.6)
		by.link(`cut ${deed.part}`, deed.at, {two: options.back})
		this.sim.boss.wear((deed.k === 'rise' ? GUARD.big : GUARD.air) * by.aimed * Math.sqrt(by.power), deed.at)
		this.announceBossHit(place, deed, {
			back: options.back,
			isAir: true,
			n: Number.round(MOVES[deed.k].dmg, 0),
			weight: deed.weight
		})
	}

	private announceBossHit(
		place: Place,
		deed: typeof Deed.cases.Cut.Type,
		hit: {readonly back: boolean; readonly isAir: boolean; readonly n: number; readonly weight: number}
	) {
		this.announce(
			News.cases.Hit.make({
				at: deed.at,
				back: hit.back,
				dir: deed.dir,
				isAir: hit.isAir,
				n: hit.n,
				part: deed.part,
				place,
				target: 'boss',
				targetId: 0,
				weight: hit.weight
			})
		)
	}

	private handleAnswer(by: Fighter, place: Place, deed: typeof Deed.cases.Answer.Type) {
		MutableHashSet.add(this.answeredBlows, `${place}:${deed.blowId}`)
		this.pendingHits = Array.filter(this.pendingHits, hit => !(hit.place === place && hit.blowId === deed.blowId))
		if (this.sim.boss.blowId !== deed.blowId && this.sim.time - deed.time > MAX_LOOKBACK) return
		if (deed.kind === 'hurt') {
			this.handleAnswerHurt(by, place, deed)
		} else if (deed.kind === 'parry') {
			this.handleAnswerParry(by, place, deed)
		} else {
			this.handleAnswerCounter(by, deed.kind)
		}
	}

	private handleAnswerCounter(by: Fighter, kind: (typeof Deed.cases.Answer.Type)['kind']) {
		if (kind === 'spring') {
			this.sim.boss.opened('spring', {by})
		} else if (kind === 'rope') {
			this.sim.boss.hooked(by)
		} else if (kind === 'over') {
			this.sim.boss.setOver(by)
			if (this.sim.boss.s === 'spent' && !this.sim.boss.touched) this.sim.boss.opened('spin', {by})
		} else if (kind === 'dodge') {
			if (Option.contains(this.sim.boss.k, 'slide')) this.sim.boss.setThrough(by)
			if (this.sim.boss.s === 'spent' && Option.contains(this.sim.boss.k, 'slide') && !this.sim.boss.touched) {
				this.sim.boss.opened('trip', {by})
			}
		}
	}

	private handleAnswerHurt(by: Fighter, place: Place, deed: typeof Deed.cases.Answer.Type) {
		if (by.inv > 0 || by.s === 'down') return
		const k = Option.contains(this.sim.boss.k, 'slide') ? 1.3 : 1
		by.hit({x: this.sim.boss.x, z: this.sim.boss.z}, k, deed.at)
		this.sim.boss.markTouched()
		this.announce(
			News.cases.Hurt.make({
				at: deed.at,
				down: by.pieces <= 0,
				fromX: this.sim.boss.x,
				fromZ: this.sim.boss.z,
				k,
				nudge: false,
				place
			})
		)
	}

	private handleAnswerParry(by: Fighter, place: Place, deed: typeof Deed.cases.Answer.Type) {
		by.setStick(deed.stickX, deed.stickZ)
		this.sim.parry(by, deed.at)
		const to = Option.flatMap(this.sim.ball, b => Option.map(b.to, p => asPlace(p.id)))
		this.announce(News.cases.Parry.make({at: deed.at, n: 1, place, to}))
	}

	private handlePass(by: Fighter, place: Place, deed: typeof Deed.cases.Pass.Type) {
		by.setStick(deed.stickX, deed.stickZ)
		Option.map(this.sim.advanceBallPass(by, deed.at), passed => {
			this.announce(
				News.cases.Parry.make({at: deed.at, n: passed.n, place, to: Option.map(passed.to, p => asPlace(p.id))})
			)
		})
	}

	private restartFight() {
		this.seed = Number.increment(this.seed)
		this.sim.start()
		this.syncRoster()
		this.pendingHits = []
		this.answeredBlows = MutableHashSet.empty<string>()
	}

	private planChange(change: Change) {
		if (Predicate.isTagged(change, 'Restart')) {
			this.restartFight()
			this.announce(News.cases.Restart.make({seed: this.seed}))
			return
		}
		const news = News.cases.Changed.make({at: this.sim.time + SOON, change})
		this.coming = [...this.coming, news]
		this.isChanged = true
		this.announce(news)
	}

	private applyComing() {
		const due = Array.filter(this.coming, item => item.at <= this.sim.time)
		if (!Array.isReadonlyArrayNonEmpty(due)) return
		this.coming = Array.filter(this.coming, item => item.at > this.sim.time)
		for (const item of due) this.choice = changed(this.choice, item.change)
		this.syncRoster()
	}

	private flushEvents() {
		for (const notice of this.sim.notices) {
			SimNotice.match(notice, {
				Again: () => {
					this.announce(News.cases.Restart.make({seed: this.seed}))
				},
				BossEvent: ev => {
					this.announce(News.cases.BossEvent.make({event: ev.event, how: ev.how, place: Option.map(ev.by, asPlace)}))
				},
				Cash: ev => {
					this.announce(News.cases.Cash.make({at: ev.at, n: ev.n, place: asPlace(ev.fighterId), sum: ev.sum}))
				},
				Clang: Function.constVoid,
				Clean: Function.constVoid,
				Ground: ev => {
					this.announce(News.cases.Ground.make({id: ev.id, state: ev.state}))
				},
				Hit: Function.constVoid,
				Hop: Function.constVoid,
				Hurt: Function.constVoid,
				Knock: Function.constVoid,
				Parry: Function.constVoid,
				Pass: Function.constVoid,
				Pull: Function.constVoid,
				Raised: ev => {
					this.announce(News.cases.Raised.make({place: asPlace(ev.fighterId), returned: ev.returned}))
				},
				Rope: Function.constVoid,
				StubBroke: ev => {
					this.announce(News.cases.StubBroke.make({i: ev.i}))
				},
				Take: Function.constVoid
			})
		}
		this.sim.ev.length = 0
		this.sim.notices.length = 0
	}

	private until(now: number) {
		const target = now - this.began
		if (target - this.sim.time > PAUSE) this.sim.time = target
		const woke = MutableRef.make(false)
		while (target - this.sim.time > 0.001) {
			this.tick(Number.min(STEP, target - this.sim.time))
			if (this.urgent) MutableRef.set(woke, true)
		}
		if (MutableRef.get(woke)) {
			this.urgent = false
			this.wakeAll(now)
		}
	}

	private tick(dt: number) {
		this.applyComing()
		if (this.dropSilentSeats(dt)) this.syncRoster()
		if (Array.isReadonlyArrayEmpty(this.peoplePlaces)) {
			this.sim.time += dt
			return
		}
		this.resolveDuePendingHits()
		const inputs = Array.map(this.sim.people, p => this.seatInput(p, dt))
		this.sim.one(dt, inputs, {first: true})
		if (this.sim.endT > (this.sim.won ? 6 : 3)) this.restartFight()
		this.flushEvents()
		this.recordBossHistory(dt)
	}

	private dropSilentSeats(dt: number) {
		return Array.reduce(this.seats, false, (dropped, seat) => seat.advanceSilent(dt) || dropped)
	}

	private resolveDuePendingHits() {
		const activePending = Array.filter(
			this.pendingHits,
			hit => !MutableHashSet.has(this.answeredBlows, `${hit.place}:${hit.blowId}`)
		)
		const dueHits = Array.filter(activePending, hit => this.sim.time >= hit.deadline)
		this.pendingHits = Array.filter(activePending, hit => this.sim.time < hit.deadline)
		for (const hit of dueHits) {
			const fighter = this.sim.people[hit.place]
			if (Predicate.isNotUndefined(fighter) && fighter.s !== 'down' && !fighter.safe && fighter.inv <= 0) {
				fighter.hit({x: hit.fromX, z: hit.fromZ}, hit.k, hit.at)
				this.sim.boss.markTouched()
				this.announce(
					News.cases.Hurt.make({
						at: hit.at,
						down: fighter.pieces <= 0,
						fromX: hit.fromX,
						fromZ: hit.fromZ,
						k: hit.k,
						nudge: false,
						place: hit.place
					})
				)
			}
		}
	}

	private seatInput(p: Fighter, dt: number) {
		if (this.seats[p.id]?.isTaken === true) {
			return {brace: p.s === 'brace', hold: false, mx: p.mx, mz: p.mz, press: [] as const, run: p.sprint}
		}
		return Option.match(this.brains[p.id] ?? Option.none(), {
			onNone: () => IDLE_INPUT,
			onSome: brain => brain.think(dt)
		})
	}

	private recordBossHistory(dt: number) {
		this.historyAcc += dt
		if (this.historyAcc < 1 / 60) return
		this.historyAcc = 0
		this.history = Array.takeRight(
			[
				...this.history,
				{
					blowId: this.sim.boss.blowId,
					face: this.sim.boss.face,
					how: this.sim.boss.how,
					open: this.sim.boss.open,
					s: this.sim.boss.s,
					time: this.sim.time,
					x: this.sim.boss.x,
					y: this.sim.boss.y,
					z: this.sim.boss.z
				}
			],
			32
		)
	}
}
