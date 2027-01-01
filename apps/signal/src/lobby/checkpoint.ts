// Only the host can resume the shared fight. A phone gets a filtered view, never this file.
import {gunzipSync, gzipSync} from 'node:zlib'

import {Array, Effect, FileSystem, MutableRef, Number, Option, Path, Schema, String, pipe} from 'effect'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {dataDirectory} from '@deslop/runtime/server/store'

import {SeatKey} from './contract.ts'
import {Lobby} from './room.ts'

import {Game} from '#rules/game.ts'
import type {Land} from '#rules/land.ts'
import {FRIENDS} from '#rules/wire.ts'

// A seat key is at most 64 ASCII bytes. Only the server keeps this tail of the page.
const KEY_BYTES = 64
// Leave a full day of 120 Hz steps before the uint32 wire limit.
const LAST_CLOCK = 0xff_ff_ff_ff - 120 * 86_400
const Clock = Schema.Int.check(Schema.isBetween({maximum: LAST_CLOCK, minimum: 0}))

export function archive(lobby: Lobby) {
	// Only the disk archive needs the Atlas. Keep its variable-length list
	// behind the fixed simulation page, outside every rollback frame.
	const seals = lobby.game.seals()
	const page = new Float64Array(lobby.game.size)
	lobby.game.save(
		page,
		Array.filter(
			Array.range(0, Number.decrement(FRIENDS)),
			slot => lobby.seats[slot]?.played === true && lobby.game.m.on[slot] === 0
		)
	)
	const world = lobby.game.breakage.snapshot(page)
	const saved = new Float64Array(Number.increment(world.length + seals.length))
	saved.set(world)
	saved.set(seals, world.length)
	saved[Number.decrement(saved.length)] = world.length
	const bytes = Buffer.alloc(saved.byteLength + KEY_BYTES * FRIENDS)
	bytes.set(new Uint8Array(saved.buffer))
	Array.forEach(lobby.seats, (seat, slot) => {
		if (seat.played) bytes.write(seat.key, saved.byteLength + slot * KEY_BYTES, KEY_BYTES, 'ascii')
	})
	return gzipSync(bytes, {level: 1})
}

// Throws for what no archive is.
const unpack = Option.liftThrowable((bytes: Uint8Array, size: number) => {
	const keys = KEY_BYTES * FRIENDS
	// The world's page has one size; wreckage and reclaimed shrines grow behind it.
	const unpacked = gunzipSync(bytes, {maxOutputLength: size * Float64Array.BYTES_PER_ELEMENT + keys + 8 * 1024 * 1024})
	const page = new Float64Array((unpacked.byteLength - keys) / Float64Array.BYTES_PER_ELEMENT)
	new Uint8Array(page.buffer).set(unpacked.subarray(0, -keys))
	const sizeOfWorld = page[Number.decrement(page.length)] ?? 0
	return {keys: unpacked.subarray(-keys), page: page.subarray(0, sizeOfWorld), seals: page.subarray(sizeOfWorld, -1)}
})

export function readLobby(land: () => Land, bytes: Uint8Array) {
	const game = new Game(land())
	return pipe(
		unpack(bytes, game.size),
		// A world of other rules is no world of ours.
		Option.filter(saved => game.load(saved.page) && Schema.is(Clock)(game.m.tick)),
		Option.map(saved => {
			game.syncSeals(Array.fromIterable(saved.seals))
			game.m.recover(saved.page)
			game.read()
			const lobby = new Lobby(game, new Game(land()))
			Array.forEach(lobby.seats, (_, slot) => {
				if (game.m.on[slot] !== 1) return
				const key = saved.keys.toString('ascii', slot * KEY_BYTES, Number.increment(slot) * KEY_BYTES)
				Option.match(Schema.decodeOption(SeatKey)(String.replace(key, /\0+$/u, '')), {
					onNone: () => {
						game.free(slot)
					},
					onSome: owner => {
						lobby.keepFor(slot, owner)
					}
				})
			})
			return lobby
		})
	)
}

export const openWorld = Effect.fn('Signal.openWorld')(function* (land: () => Land) {
	const fs = yield* FileSystem.FileSystem
	const file = (yield* Path.Path).join(yield* dataDirectory, 'world.gz')
	const saved = yield* Effect.option(fs.readFile(file))
	const known = Option.flatMap(saved, bytes => readLobby(land, bytes))
	// Worlds are disposable: the first save of a new one replaces what could not be read.
	if (Option.isSome(saved) && Option.isNone(known)) {
		yield* Effect.logWarning('The saved world could not be read, so a new one starts')
	}
	const lobby = Option.getOrElse(known, () => {
		const game = new Game(land())
		game.start(0)
		return new Lobby(game, new Game(land()))
	})
	const written = MutableRef.make({at: lobby.clock, touched: lobby.touched})
	const save = Effect.gen(function* () {
		// Capture the step before yielding: the clock advances during both disk writes.
		const before = written.current
		if (lobby.clock === before.at) return false
		const next = {at: lobby.clock, touched: lobby.touched}
		yield* fs.writeFile(`${file}.next`, archive(lobby), {mode: 0o600})
		yield* fs.rename(`${file}.next`, file)
		written.current = next
		// A page left open keeps the clock running, and that alone is no news.
		return next.touched !== before.touched
	})
	yield* Effect.addFinalizer(() => Effect.ignore(save, {log: 'Warn', message: 'Last Signal checkpoint failed'}))
	yield* everySoOften('Signal.checkpoint', {every: '1 second', failed: 'Signal checkpoint failed'}, save)
	return lobby
})
