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
	Result,
	Stream,
	String,
	Struct
} from 'effect'

import {TestClock} from 'effect/testing'

import {CurrentGuest, GuestId} from '@deslop/runtime/shared/auth'

import {archive, readLobby} from './checkpoint.ts'
import {LobbyInput, LobbyJoin, SeatKey} from './contract.ts'
import {Lobby} from './room.ts'
import type {Line} from './room.ts'
import {makeWorldLobby} from './server.ts'

import {Commands} from '#rules/commands.ts'
import type {WireEvent} from '#rules/frame.ts'
import {Game} from '#rules/game.ts'
import {createTestLand} from '#rules/land.ts'
import {forRange} from '#rules/math.ts'
import {Phone} from '#rules/phone.ts'
import {ActorInput, BLOCK, FRIENDS, HZ, LANES, Word} from '#rules/wire.ts'

// The connection nothing gets through on.
const STALLED = 2
// 150 ms in each direction.
const DELAY = 18

// One phone 150 ms away, both ways, each packet on the next of four connections.
class Friend {
	bytes = 0
	readonly slot: number
	private away: readonly {readonly at: number; readonly run: () => void}[] = []
	private playing = 0
	private readonly input = new ActorInput()
	private readonly lobby: Lobby
	readonly blows = Array.empty<WireEvent>()
	private phone: Option.Option<Phone> = Option.none()

	constructor(lobby: Lobby, key: string) {
		this.lobby = lobby
		this.slot = Option.getOrElse(
			lobby.connect(key, {
				departed: Function.constUndefined,
				end: Function.constUndefined,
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

	private later(run: () => void) {
		this.away = Array.append(this.away, {at: this.lobby.clock + DELAY, run})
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
		this.away = Array.drop(this.away, here.length)
		for (const one of here) one.run()
		if (Option.isNone(this.phone)) return
		while (this.open.now < this.lobby.clock + DELAY) {
			const tick = Number.increment(this.open.now)
			this.open.follow(this.lobby.clock + DELAY, () => {
				this.playing = Number.increment(this.playing)
				this.ask(this.playing)
				return this.input
			})
			if (tick % BLOCK === 0 && (tick / BLOCK) % LANES !== STALLED) this.speak(this.open.mine.packet(tick))
		}
	}

	private speak(packet: Uint8Array) {
		this.bytes += packet.byteLength
		this.later(() => {
			assert.isTrue(this.lobby.hear(this.slot, packet))
		})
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

const silent: Line = {
	departed: Function.constUndefined,
	end: Function.constUndefined,
	seed: Function.constUndefined,
	send: Function.constUndefined
}

describe('one lobby', () => {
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

	it('keeps two phones in the same fight, 150 ms away and with one connection stalled', () => {
		const lobby = newLobby(1)
		const first = new Friend(lobby, 'friend-one')
		const second = new Friend(lobby, 'friend-two')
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
		forRange(0, HZ + 5, () => {
			lobby.pulse()
		})
		assert.isFalse(lobby.game.m.fighting(0))
		assert.isFalse(lobby.game.v[0]?.on ?? true)
		const next = Result.getOrThrow(readLobby(createTestLand, archive(lobby)))
		assert.isFalse(next.game.m.fighting(0))
		assert.deepStrictEqual(next.connect('friend-alpha', silent), Option.some(0))
		assert.strictEqual(next.game.v[0]?.hp, 73)
		assert.strictEqual(next.game.v[0]?.x, hero.place.x)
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
		const next = Result.getOrThrow(readLobby(createTestLand, archive(lobby)))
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
		const next = Result.getOrThrow(readLobby(createTestLand, saved))
		assert.strictEqual(next.clock, lobby.game.m.tick)
		assert.deepStrictEqual(next.connect('friend-bravo', silent), Option.some(1))
		assert.deepStrictEqual(next.connect('friend-alpha', silent), Option.some(0))
		assert.strictEqual(next.game.v[1]?.hp, 71)
		assert.isTrue(Result.isFailure(readLobby(createTestLand, saved.subarray(0, 30))))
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
		const next = Result.getOrThrow(readLobby(createTestLand, archive(lobby)))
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
			const second = LobbyJoin.make({key: SeatKey.make('friend-00000002')})
			const active = yield* Effect.forkChild(Stream.runDrain(service.join(LobbyJoin.make({key}), client, ALONE)))
			yield* TestClock.adjust('100 millis')
			const denied = yield* service.join(second, client, ALONE).pipe(Stream.runHead, soon, Effect.exit)
			assert.strictEqual(denied._tag, 'Failure')
			yield* Fiber.interrupt(active)
			const early = yield* service.join(second, client, ALONE).pipe(Stream.runHead, soon, Effect.exit)
			assert.strictEqual(early._tag, 'Failure')
			yield* TestClock.adjust('1 second')
			const first = Option.getOrThrow(yield* soon(Stream.runHead(service.join(LobbyJoin.make({key}), client, ALONE))))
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
					.join(LobbyJoin.make({key}), {id}, who)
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
})
