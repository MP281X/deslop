import {gzipSync} from 'node:zlib'

import {assert, describe, it} from '@effect/vitest'

import {Array, Effect, Fiber, Function, MutableRef, Number, Option, Predicate, Stream} from 'effect'

import {TestClock} from 'effect/testing'

import {LobbyInput, LobbyJoin, LobbyRestore, SeatKey, StartRecord} from './contract.ts'
import {LEASE, Lobby} from './room.ts'
import {makeWorldLobby} from './server.ts'

import {createTestLand} from '#rules/land.ts'
import {forRange} from '#rules/math.ts'
import {Game, StandInMany} from '#rules/simulation.ts'
import {BLOCK, ENEMIES, FRIENDS, HZ, LANES, Tape, WAIT, Word, ActorInput} from '#rules/wire.ts'

describe('one lobby and four-lane transport invariants', () => {
	it('rotates 40 Hz packets across 4 lanes: 0 lost defences under 1 stalled lane and under 20 kB/s per phone', () => {
		const land = createTestLand()
		const game = new Game(options => new StandInMany(options), land)
		game.start(0)
		const lobby = new Lobby(game)

		const downBytes = MutableRef.make(0)
		const upBytes = MutableRef.make(0)
		const seat = lobby.connect('player-lane-test-01', bytes => {
			downBytes.current += bytes.byteLength
		})
		assert.strictEqual(seat, 0)

		const tape = new Tape()
		const input = new ActorInput()
		const stalledLane = 2
		const seconds = 5
		const totalTicks = seconds * HZ
		const sentDefences = MutableRef.make(0)
		const receivedDefences = MutableRef.make(0)

		lobby.before = Option.some((_step, control) => {
			const c = control[seat]
			if (Predicate.isNotUndefined(c) && (c.word === Word.Parry || c.word === Word.Dodge)) {
				MutableRef.increment(receivedDefences)
			}
		})

		forRange(1, Number.increment(totalTicks), tick => {
			input.x = Math.sin(tick * 0.04) * 0.7
			input.z = Math.cos(tick * 0.04) * 0.7
			const isParry = tick % 45 === 10
			const isDodge = tick % 45 === 28
			const dodgeWord = isDodge ? Word.Dodge : Word.None
			input.word = isParry ? Word.Parry : dodgeWord
			input.way = 0.5
			if (isParry || isDodge) MutableRef.increment(sentDefences)
			tape.put(tick, input)

			if (tick % BLOCK === 0) {
				const lane = Math.floor(tick / BLOCK) % LANES
				const pkt = tape.packet(tick)
				upBytes.current += pkt.byteLength
				if (lane !== stalledLane) assert.isTrue(lobby.hear(seat, pkt))
			}
			lobby.pulse()
		})

		assert.isAbove(sentDefences.current, 20)
		assert.strictEqual(receivedDefences.current, sentDefences.current)
		assert.strictEqual(lobby.seats[seat]?.tape.refused, 0)
		assert.isBelow((upBytes.current + downBytes.current) / seconds, 20_000)
	})

	it('continues closing settled steps after 250 ms silence and lets a player reclaim within 20 s', () => {
		const land = createTestLand()
		const game = new Game(options => new StandInMany(options), land)
		game.start(0)
		const lobby = new Lobby(game)

		const seatA = lobby.connect('player-active-0001', Function.constUndefined)
		const seatB = lobby.connect('player-silent-0002', Function.constUndefined)
		assert.strictEqual(seatA, 0)
		assert.strictEqual(seatB, 1)

		const tapeA = new Tape()
		const tapeB = new Tape()
		const inp = new ActorInput()
		const gaps = MutableRef.make(0)
		lobby.gap = Option.some(slot => {
			if (slot === seatB) MutableRef.increment(gaps)
		})

		forRange(1, 7, tick => {
			inp.z = 0.5
			tapeA.put(tick, inp)
			tapeB.put(tick, inp)
			if (tick % BLOCK === 0) {
				lobby.hear(seatA, tapeA.packet(tick))
				lobby.hear(seatB, tapeB.packet(tick))
			}
			lobby.pulse()
		})

		forRange(7, 52, tick => {
			tapeA.put(tick, inp)
			if (tick % BLOCK === 0) lobby.hear(seatA, tapeA.packet(tick))
			lobby.pulse()
		})
		assert.isAtLeast(gaps.current, 1)
		assert.isAtLeast(game.m.tick, 45)

		lobby.disconnect(seatB, Function.constUndefined)
		forRange(52, 100, tick => {
			tapeA.put(tick, inp)
			if (tick % BLOCK === 0) lobby.hear(seatA, tapeA.packet(tick))
			lobby.pulse()
		})
		assert.strictEqual(lobby.connect('player-silent-0002', Function.constUndefined), seatB)
		assert.strictEqual(LEASE, 20 * HZ)
		assert.strictEqual(WAIT, 30)
	})

	it.effect(
		'runs one lobby over Effect RPC and restores state after server restart',
		Effect.fnUntraced(function* () {
			const service = yield* makeWorldLobby()
			const firstKey = SeatKey.make('friend-00000001')
			const firstEvent = yield* Stream.runHead(
				service.join(LobbyJoin.make({hasBackup: false, key: firstKey, preferredSeat: -1}))
			)
			assert.isTrue(Option.isSome(firstEvent))
			Option.map(firstEvent, event => {
				assert.isTrue(Predicate.isTagged(event, 'Checkpoint'))
				if (Predicate.isTagged(event, 'Checkpoint')) {
					assert.strictEqual(event.slot, 0)
					assert.strictEqual(event.friends, FRIENDS)
					assert.strictEqual(event.enemies, ENEMIES)
				}
			})

			// Disconnected seat ignores input safely.
			const afterLeave = yield* Effect.exit(
				service.input(LobbyInput.make({key: firstKey, packet: new Uint8Array([99])}))
			)
			assert.strictEqual(afterLeave._tag, 'Success')

			// Fresh server process requests restore from returning client with backup.
			const fresh = yield* makeWorldLobby()
			const restoreKey = SeatKey.make('returning-0001')
			const backupGame = new Game(options => new StandInMany(options), createTestLand())
			backupGame.start(1)
			const backupBuf = new Float64Array(backupGame.size)
			backupGame.save(backupBuf)
			const backupBytes = Uint8Array.from(
				gzipSync(new Uint8Array(backupBuf.buffer, backupBuf.byteOffset, backupBuf.byteLength))
			)

			const events = Array.fromIterable(
				yield* fresh.join(LobbyJoin.make({hasBackup: true, key: restoreKey, preferredSeat: 0})).pipe(
					Stream.take(2),
					Stream.tap(ev =>
						Predicate.isTagged(ev, 'RestoreRequest')
							? fresh.restore(LobbyRestore.make({checkpoint: backupBytes, key: restoreKey, seat: 0}))
							: Effect.void
					),
					Stream.runCollect
				)
			)
			assert.strictEqual(events[0]?._tag, 'RestoreRequest')
			assert.strictEqual(events[1]?._tag, 'Checkpoint')
		})
	)

	it.effect(
		'rejects invalid restore checkpoints without locking out friends and times out stalled restores',
		Effect.fnUntraced(function* () {
			const fresh = yield* makeWorldLobby()
			const badKey = SeatKey.make('bad-restore-01')
			const nextKey = SeatKey.make('next-friend-01')
			const backupGame = new Game(options => new StandInMany(options), createTestLand())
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
			const nextEvent = yield* Stream.runHead(
				fresh.join(LobbyJoin.make({hasBackup: false, key: nextKey, preferredSeat: -1}))
			)
			assert.isTrue(Option.isSome(nextEvent))
			Option.map(nextEvent, ev => {
				assert.isTrue(Predicate.isTagged(ev, 'Checkpoint'))
				if (Predicate.isTagged(ev, 'Checkpoint')) assert.strictEqual(ev.tick, 0)
			})

			// A stalled hasBackup client expires after the restore timeout so others can join.
			const stalled = yield* makeWorldLobby()
			const stallFiber = yield* Effect.forkChild(
				Stream.runDrain(stalled.join(LobbyJoin.make({hasBackup: true, key: badKey, preferredSeat: 0})))
			)
			yield* Effect.yieldNow
			yield* TestClock.adjust('6 seconds')
			const recovered = yield* Stream.runHead(
				stalled.join(LobbyJoin.make({hasBackup: false, key: nextKey, preferredSeat: -1}))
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
