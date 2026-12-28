import {gzipSync} from 'node:zlib'

import {assert, describe, it} from '@effect/vitest'

import {Array, Effect, Fiber, Function, Match, Number, Option, Predicate, Stream} from 'effect'

import {TestClock} from 'effect/testing'

import {LobbyInput, LobbyJoin, LobbyRestore, SeatKey, StartRecord} from './contract.ts'
import {Lobby} from './room.ts'
import type {Line} from './room.ts'
import {makeWorldLobby} from './server.ts'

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

// The first state comes with the next step of the world.
const soon = Effect.fnUntraced(function* <A, E, R>(run: Effect.Effect<A, E, R>) {
	const fiber = yield* Effect.forkChild(run)
	yield* Effect.yieldNow
	yield* TestClock.adjust('100 millis')
	return yield* Fiber.join(fiber)
})

const silent: Line = {seed: Function.constUndefined, send: Function.constUndefined}

describe('one lobby', () => {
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
		lobby.disconnect(0, silent)
		forRange(0, 19 * HZ, () => {
			lobby.pulse()
		})
		assert.deepStrictEqual(lobby.connect('player-other', silent), Option.some(1))
		assert.deepStrictEqual(lobby.connect('player-silent', silent), Option.some(0))
		lobby.disconnect(0, silent)
		forRange(0, 21 * HZ, () => {
			lobby.pulse()
		})
		assert.strictEqual(lobby.game.m.on[0], 0)
		assert.deepStrictEqual(lobby.connect('player-third', silent), Option.some(0))
	})

	it.effect(
		'runs one lobby over Effect RPC and restores state after server restart',
		Effect.fnUntraced(function* () {
			const service = yield* makeWorldLobby(createTestLand)
			const firstKey = SeatKey.make('friend-00000001')
			const firstEvent = yield* soon(
				Stream.runHead(service.join(LobbyJoin.make({hasBackup: false, key: firstKey, preferredSeat: -1})))
			)
			assert.isTrue(Option.isSome(firstEvent))
			Option.map(firstEvent, event => {
				assert.isTrue(Predicate.isTagged(event, 'Checkpoint'))
				if (Predicate.isTagged(event, 'Checkpoint')) {
					assert.strictEqual(event.slot, 0)
				}
			})

			// Disconnected seat ignores input safely.
			const afterLeave = yield* Effect.exit(
				service.input(LobbyInput.make({key: firstKey, packet: new Uint8Array([99])}))
			)
			assert.strictEqual(afterLeave._tag, 'Success')

			// Fresh server process requests restore from returning client with backup.
			const fresh = yield* makeWorldLobby(createTestLand)
			const restoreKey = SeatKey.make('returning-0001')
			const backupGame = new Game(createTestLand())
			backupGame.start(1)
			const backupBuf = new Float64Array(backupGame.size)
			backupGame.save(backupBuf)
			const backupBytes = Uint8Array.from(
				gzipSync(new Uint8Array(backupBuf.buffer, backupBuf.byteOffset, backupBuf.byteLength))
			)

			const events = Array.fromIterable(
				yield* soon(
					fresh.join(LobbyJoin.make({hasBackup: true, key: restoreKey, preferredSeat: 0})).pipe(
						Stream.take(2),
						Stream.tap(ev =>
							Predicate.isTagged(ev, 'RestoreRequest')
								? fresh.restore(LobbyRestore.make({checkpoint: backupBytes, key: restoreKey, seat: 0}))
								: Effect.void
						),
						Stream.runCollect
					)
				)
			)
			assert.strictEqual(events[0]?._tag, 'RestoreRequest')
			assert.strictEqual(events[1]?._tag, 'Checkpoint')
		})
	)

	it.effect(
		'rejects invalid restore checkpoints without locking out friends and times out stalled restores',
		Effect.fnUntraced(function* () {
			const fresh = yield* makeWorldLobby(createTestLand)
			const badKey = SeatKey.make('bad-restore-01')
			const nextKey = SeatKey.make('next-friend-01')
			const backupGame = new Game(createTestLand())
			backupGame.start(1)
			const badBuf = new Float64Array(backupGame.size)
			backupGame.save(badBuf)
			// Corrupt tick past uint32 range.
			badBuf[0] = 1e15
			const badBytes = Uint8Array.from(gzipSync(new Uint8Array(badBuf.buffer, badBuf.byteOffset, badBuf.byteLength)))

			const badRestoreExit = yield* fresh
				.join(LobbyJoin.make({hasBackup: true, key: badKey, preferredSeat: 0}))
				.pipe(
					Stream.take(1),
					Stream.runDrain,
					Effect.andThen(Effect.exit(fresh.restore(LobbyRestore.make({checkpoint: badBytes, key: badKey, seat: 0}))))
				)
			assert.strictEqual(badRestoreExit._tag, 'Failure')

			// Next friend must not be locked out and must get a fresh world at tick 0.
			const nextEvent = yield* soon(
				Stream.runHead(fresh.join(LobbyJoin.make({hasBackup: false, key: nextKey, preferredSeat: -1})))
			)
			assert.isTrue(Option.isSome(nextEvent))
			Option.map(nextEvent, ev => {
				assert.isTrue(Predicate.isTagged(ev, 'Checkpoint'))
				if (Predicate.isTagged(ev, 'Checkpoint')) assert.isBelow(ev.clock, 10)
			})

			// A stalled hasBackup client expires after the restore timeout so others can join.
			const stalled = yield* makeWorldLobby(createTestLand)
			const stallFiber = yield* Effect.forkChild(
				Stream.runDrain(stalled.join(LobbyJoin.make({hasBackup: true, key: badKey, preferredSeat: 0})))
			)
			yield* Effect.yieldNow
			yield* TestClock.adjust('6 seconds')
			const recovered = yield* soon(
				Stream.runHead(stalled.join(LobbyJoin.make({hasBackup: false, key: nextKey, preferredSeat: -1})))
			)
			assert.isTrue(Option.isSome(recovered))
			Option.map(recovered, ev => {
				assert.isTrue(Predicate.isTagged(ev, 'Checkpoint'))
			})
			yield* stalled.start(
				StartRecord.make({
					bytes: [[120, 50_000]],
					files: [['page', 0, 10, 20, 25, 80, 120, 97_000]],
					first: 420,
					gpu: 180,
					kept: false,
					load: 380,
					marks: [['first', 420]],
					parts: {'test-0': [360, 14]},
					ready: 610,
					run: 1_700_000_000_000,
					runs: 420
				})
			)
			yield* Fiber.interrupt(stallFiber)
		})
	)
})
