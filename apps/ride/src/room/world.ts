// The client's view of a fight: your own person moves at once on your machine and is corrected softly,
// while cuts and dodges you see succeed are sent to the server with their timestamps and stay successes.
import {Array, Function, MutableRef, Number, Option, Predicate} from 'effect'

import {BASE_FIGHTERS, Deed, News, TODAY, changed} from './contract.ts'
import type {Change, ChangedNews, Choice, Join, Moved, Place, Run, Welcome} from './contract.ts'
import {applyFight, applyFighter, asPlace, packFight, packFighter, packHand} from './sync.ts'

import {bossById} from '#bosses/list.ts'
import {placeById} from '#places/list.ts'
import {syncFriendBrains} from '#rules/brain.ts'
import type {Brain} from '#rules/brain.ts'
import {damp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {IDLE_INPUT, STEP, Sim, SimNotice} from '#rules/sim.ts'
import type {FighterInput, SimEvent} from '#rules/sim.ts'

export type Tell = (deed: Deed) => void

export class World {
	readonly sim: Sim
	choice: Choice = TODAY
	coming: readonly ChangedNews[] = []
	heard = 0
	isOnline = false
	people: readonly Place[] = [0]
	place: Place = 0
	run: typeof Run.Type
	seed: number
	// Visual-only soft correction offset for your own fighter, decays to 0 smoothly.
	errX = 0
	errY = 0
	errZ = 0
	// Events collected for visuals/HUD/sound to consume each frame.
	events: SimEvent[] = []

	private brains: readonly Option.Option<Brain>[] = Array.makeBy(8, Option.none)
	private readonly tell: Tell
	private left = 0
	private lastInput: FighterInput = IDLE_INPUT
	private sentBlowId = -1
	private cashed = -9

	constructor(tell: Tell, seed: {readonly dice: number; readonly learn?: boolean; readonly run: typeof Run.Type}) {
		this.tell = tell
		this.run = seed.run
		this.seed = seed.dice
		this.sim = new Sim({
			boss: bossById(this.choice.one.boss),
			friends: Number.round(this.choice.sliders.friends, 0),
			learn: seed.learn ?? false,
			place: placeById(this.choice.one.place),
			seed: this.seed
		})
		this.sim.authority = 'local'
		this.syncBrains()
	}

	get mine() {
		return this.sim.me
	}

	isAlone() {
		return this.people.length <= 1
	}

	private syncBrains() {
		this.brains = syncFriendBrains(this.sim, this.brains, p => p === this.sim.me)
	}

	// Whose blades are told by somebody else's machine.
	private syncAway() {
		for (const p of this.sim.people) {
			p.setAway({isAway: this.isOnline && p !== this.sim.me && Array.contains(this.people, asPlace(p.id))})
		}
	}

	save() {
		return packFight(this.sim, {
			choice: this.choice,
			coming: this.coming,
			heard: this.heard,
			run: this.run,
			seed: this.seed
		})
	}

	mark() {
		return packFighter(this.sim.me)
	}

	hand() {
		return packHand(this.sim.me)
	}

	restore(join: Join) {
		this.run = join.fight.run
		this.seed = join.fight.seed
		this.choice = join.fight.choice
		this.coming = join.fight.coming
		this.heard = join.fight.heard
		this.place = join.place
		applyFight(this.sim, join.fight)
		this.sim.ensureCount(Number.max(BASE_FIGHTERS, Number.increment(join.place)))
		const me = this.sim.people[join.place]
		if (Predicate.isNotUndefined(me)) {
			this.sim.me = me
			applyFighter(me, join.mark)
		}
		this.syncBrains()
	}

	join(welcome: Welcome, options: {readonly isLive: boolean}) {
		const isSame = welcome.fight.run === this.run
		const oldX: number = this.sim.me.x
		const oldY: number = this.sim.me.y
		const oldZ: number = this.sim.me.z
		this.isOnline = true
		this.sentBlowId = -1
		this.sim.authority = 'client'
		this.run = welcome.fight.run
		this.seed = welcome.fight.seed
		this.choice = welcome.fight.choice
		this.coming = welcome.fight.coming
		this.heard = welcome.fight.heard
		this.people = welcome.people
		this.place = welcome.place
		this.sim.ensureCount(Number.max(welcome.fighters.length, Number.increment(welcome.place)))
		applyFight(this.sim, welcome.fight)
		for (const f of welcome.fighters) {
			const fighter = this.sim.people[f.place]
			if (Predicate.isNotUndefined(fighter)) applyFighter(fighter, f)
		}
		const mine = this.sim.people[welcome.place]
		if (Predicate.isNotUndefined(mine)) {
			this.sim.me = mine
			this.errX = isSame && options.isLive ? oldX - mine.x : 0
			this.errY = isSame && options.isLive ? oldY - mine.y : 0
			this.errZ = isSame && options.isLive ? oldZ - mine.z : 0
		}
		this.syncAway()
		this.syncBrains()
	}

	disconnect() {
		this.isOnline = false
		this.sim.authority = 'local'
		this.syncAway()
		this.syncBrains()
	}

	change(change: Change) {
		if (Predicate.isTagged(change, 'Restart')) {
			this.sim.start()
			this.syncBrains()
			return
		}
		this.choice = changed(this.choice, change)
		if (!this.isOnline) {
			this.sim.ensureCount(Number.increment(Number.round(this.choice.sliders.friends, 0)))
			this.syncBrains()
		}
	}

	private pushEvent(t: string, options: {readonly v?: unknown; readonly who?: unknown} = {}) {
		this.events = [...this.events, {t, v: options.v, who: options.who}]
	}

	hear(news: News) {
		this.heard = Number.increment(this.heard)
		News.match(news, {
			BossEvent: ev => {
				this.pushEvent(ev.event, {v: ev.how, who: this.sim.boss})
				if (ev.event === 'rises') this.sim.boss.pushUp(this.sim.me)
				if (ev.event === 'second') this.sim.boss.pushTurn(this.sim.me)
			},
			Cash: ev => {
				// Seen here already, unless the last cut cashed it there.
				if (ev.place === this.place && this.sim.time - this.cashed < 1) return
				this.pushEvent('cash', {v: {at: ev.at, marks: [], n: ev.n, sum: ev.sum}, who: this.sim.people[ev.place]})
			},
			Changed: ev => {
				this.coming = [...this.coming, ev]
			},
			Clang: ev => {
				if (ev.place !== this.place) {
					this.pushEvent('clang', {v: {at: ev.at, dir: ev.dir, part: ev.part}, who: this.sim.people[ev.place]})
				}
			},
			Ground: ev => {
				const tile = this.sim.ground.list[ev.id]
				if (Predicate.isNotUndefined(tile)) this.pushEvent('ground', {v: ev.state, who: tile})
			},
			Hit: ev => {
				if (ev.place !== this.place) {
					this.pushEvent('hit', {
						v: {air: ev.isAir, at: ev.at, dir: ev.dir, foe: ev.target === 'foe', n: ev.n, part: ev.part, w: ev.weight},
						who: this.sim.people[ev.place]
					})
				}
			},
			Hurt: ev => {
				this.hearHurt(ev)
			},
			Parry: ev => {
				if (ev.place !== this.place) {
					this.pushEvent(ev.n > 1 ? 'pass' : 'parry', {v: {at: ev.at, n: ev.n}, who: this.sim.people[ev.place]})
				}
			},
			Pull: ev => {
				const target = this.sim.people[ev.target]
				if (Predicate.isNotUndefined(target) && ev.by !== this.place) {
					this.pushEvent('pull', {v: {who: target}, who: this.sim.people[ev.by]})
				}
			},
			Raised: ev => {
				const who = this.sim.people[ev.place]
				if (Predicate.isUndefined(who) || ev.place !== this.place || who.s !== 'down') {
					this.pushEvent(ev.returned ? 'return' : 'raised', {who})
				} else if (ev.returned) {
					who.returnFromAbove()
				} else {
					who.stand()
				}
			},
			Restart: ev => {
				this.seed = ev.seed
				this.sentBlowId = -1
				this.sim.start()
				this.syncBrains()
			},
			StubBroke: ev => {
				const stub = this.sim.stubs[ev.i]
				if (Predicate.isNotUndefined(stub)) {
					stub.tall = 0.32
					this.pushEvent('break', {who: stub})
				}
			},
			Take: ev => {
				const who = this.sim.people[ev.place]
				if (Predicate.isNotUndefined(who)) who.hold(ev.weapon)
				if (ev.place !== this.place) this.pushEvent('take', {v: ev.weapon, who})
			}
		})
	}

	private hearHurt(ev: typeof News.cases.Hurt.Type) {
		const who = this.sim.people[ev.place]
		if (Predicate.isUndefined(who)) return
		if (ev.place === this.place) {
			// Felt here already.
			if (!ev.nudge && who.inv > 0) return
			const notices: readonly SimNotice[] = this.sim.notices
			const oldX: number = who.x
			const oldY: number = who.y
			const oldZ: number = who.z
			if (ev.nudge) {
				who.nudge(who, Math.atan2(who.x - ev.fromX, who.z - ev.fromZ), ev.at, ev.k)
			} else {
				who.hit({x: ev.fromX, z: ev.fromZ}, ev.k, ev.at)
			}
			// The server told this one: it needs no answer.
			this.sim.notices = [...notices]
			this.errX += oldX - who.x
			this.errY += oldY - who.y
			this.errZ += oldZ - who.z
			return
		}
		const hurtTag = ev.nudge ? 'nudge' : 'hurt'
		this.pushEvent(ev.down ? 'down' : hurtTag, {v: {at: ev.at}, who})
	}

	// What you did just now and the server has not answered yet stays as you see it.
	applyMoved(moved: Moved, how: {readonly hasUntold: boolean; readonly late: number}) {
		this.people = moved.people
		this.sim.won = moved.won
		this.sim.lost = moved.lost
		this.sim.ensureCount(Number.max(moved.fighters.length, Number.increment(this.place)))
		this.sim.ground.apply(moved.tiles)
		this.sim.applyStubs(moved.stubs)
		this.sim.applyItems(moved.items)
		this.sim.boss.applySyncMark(moved.boss, how.late, {soft: true})
		if (!how.hasUntold) {
			this.sim.applyChain(moved.chain)
			this.sim.applyBall(moved.ball)
		}
		this.sim.applyFoes(moved.foes)
		for (const mark of moved.fighters) {
			const fighter = this.sim.people[mark.place]
			const isMine = mark.place === this.place
			if (Predicate.isNotUndefined(fighter) && !(isMine && how.hasUntold)) {
				applyFighter(fighter, mark, isMine ? {isSelf: true} : {soft: 0.45})
			}
		}
		this.syncAway()
		this.syncBrains()
	}

	// Steps local simulation and turns local player successes into lag-compensated deeds when online.
	step(wall: number, input: FighterInput, serverSeconds: Option.Option<number>) {
		this.lastInput = input
		this.errX = damp(this.errX, 0, 18, wall)
		this.errY = damp(this.errY, 0, 18, wall)
		this.errZ = damp(this.errZ, 0, 18, wall)
		const due = Array.filter(this.coming, item => item.at <= this.sim.time)
		if (Array.isReadonlyArrayNonEmpty(due)) {
			this.coming = Array.filter(this.coming, item => item.at > this.sim.time)
			for (const item of due) this.change(item.change)
		}
		Option.map(serverSeconds, target => {
			if (Math.abs(target - this.sim.time) > 0.35) this.sim.time = target
		})
		this.left = Number.min(this.left + wall, 0.05)
		const isFirst = MutableRef.make(true)
		while (this.left >= STEP - 1e-6) {
			this.left -= STEP
			const stepInput: FighterInput = MutableRef.get(isFirst) ? this.lastInput : {...this.lastInput, press: []}
			MutableRef.set(isFirst, false)
			const allInputs = Array.map(this.sim.people, p => this.stepFighterInput(p, stepInput))
			this.sim.one(STEP, allInputs, {first: true})
			this.harvestLocalEvents()
		}
	}

	private stepFighterInput(p: Sim['people'][number], stepInput: FighterInput) {
		if (p === this.sim.me) return stepInput
		if (this.isOnline) return {brace: p.s === 'brace', hold: false, mx: p.mx, mz: p.mz, press: [], run: p.sprint}
		return Option.match(this.brains[p.id] ?? Option.none(), {
			onNone: () => IDLE_INPUT,
			onSome: brain => brain.think(STEP)
		})
	}

	private tellAnswer(kind: (typeof Deed.cases.Answer.Type)['kind'], at: Vec3) {
		this.tell(
			Deed.cases.Answer.make({
				at,
				blowId: this.sim.boss.blowId,
				kind,
				stickX: this.sim.me.mx,
				stickZ: this.sim.me.mz,
				time: this.sim.time
			})
		)
	}

	private harvestLocalEvents() {
		this.events = [...this.events, ...this.sim.ev]
		if (this.isOnline) {
			for (const notice of this.sim.notices) this.reportNotice(notice)
		}
		this.sim.ev.length = 0
		this.sim.notices.length = 0
	}

	private reportNotice(notice: SimNotice) {
		const me = this.sim.me
		const boss = this.sim.boss
		SimNotice.match(notice, {
			Again: Function.constVoid,
			BossEvent: Function.constVoid,
			Cash: ev => {
				if (ev.fighterId !== me.id) return
				this.cashed = this.sim.time
				this.tell(Deed.cases.Cash.make({time: this.sim.time}))
			},
			Clang: ev => {
				if (ev.fighterId !== me.id) return
				this.tell(
					Deed.cases.Cut.make({
						at: ev.at,
						dir: ev.dir,
						isAir: !me.ground,
						k: Option.getOrElse(me.k, Function.constant('l1' as const)),
						moveN: me.n,
						part: ev.part,
						target: 'boss',
						targetId: 0,
						time: this.sim.time,
						weight: 0.2
					})
				)
			},
			Clean: ev => {
				if (ev.fighterId !== me.id || boss.blowId === this.sentBlowId) return
				this.sentBlowId = boss.blowId
				this.tellAnswer(ev.over ? 'over' : 'dodge', [me.x, me.y + 0.5, me.z])
			},
			Friend: ev => {
				if (ev.fighterId !== me.id) return
				this.tell(
					Deed.cases.Cut.make({
						at: ev.at,
						dir: [0, 1, 0],
						isAir: !me.ground,
						k: Option.getOrElse(me.k, Function.constant('l1' as const)),
						moveN: me.n,
						part: 'friend',
						target: 'friend',
						targetId: ev.targetId,
						time: this.sim.time,
						weight: 0.2
					})
				)
			},
			Ground: Function.constVoid,
			Hit: ev => {
				if (ev.fighterId !== me.id) return
				this.tell(
					Deed.cases.Cut.make({
						at: ev.at,
						dir: ev.dir,
						isAir: ev.air,
						k: Option.getOrElse(me.k, Function.constant('l1' as const)),
						moveN: me.n,
						part: ev.part,
						target: ev.foe ? 'foe' : 'boss',
						targetId: ev.targetId,
						time: this.sim.time,
						weight: ev.w
					})
				)
			},
			Hop: ev => {
				if (ev.fighterId !== me.id) return
				if (ev.k === 'door' && Option.contains(boss.k, 'shove') && boss.s === 'blow') {
					this.sentBlowId = boss.blowId
					this.tellAnswer('spring', ev.at)
				} else {
					this.tell(Deed.cases.Bounce.make({at: ev.at, k: ev.k, time: this.sim.time}))
				}
			},
			Hurt: ev => {
				if (ev.fighterId !== me.id || boss.s !== 'blow' || boss.blowId === this.sentBlowId) return
				this.sentBlowId = boss.blowId
				this.tellAnswer('hurt', ev.at)
			},
			Knock: ev => {
				const downed = this.sim.people[ev.downedId]
				if (ev.fighterId !== me.id || Predicate.isUndefined(downed)) return
				this.tell(
					Deed.cases.Cut.make({
						at: [downed.x, downed.y + 0.4, downed.z],
						dir: [0, 1, 0],
						isAir: false,
						k: 'l1',
						moveN: me.n,
						part: 'down',
						target: 'down',
						targetId: downed.id,
						time: this.sim.time,
						weight: 0.2
					})
				)
			},
			Parry: ev => {
				if (ev.fighterId !== me.id) return
				this.sentBlowId = boss.blowId
				this.tellAnswer('parry', ev.at)
			},
			Pass: ev => {
				if (ev.fighterId !== me.id) return
				this.tell(Deed.cases.Pass.make({at: ev.at, stickX: me.mx, stickZ: me.mz, time: this.sim.time}))
			},
			Pull: ev => {
				if (ev.fighterId !== me.id) return
				this.tell(Deed.cases.Pull.make({target: asPlace(ev.targetId)}))
			},
			Raised: Function.constVoid,
			Rope: ev => {
				if (ev.fighterId === me.id && Option.exists(me.rope, r => r.boss)) {
					this.tellAnswer('rope', [me.x, Number.increment(me.y), me.z])
				}
			},
			StubBroke: Function.constVoid,
			Take: ev => {
				if (ev.fighterId === me.id) this.tell(Deed.cases.Take.make({stickX: me.mx, stickZ: me.mz, want: me.yaw}))
			}
		})
	}
}
