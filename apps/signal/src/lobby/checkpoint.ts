// Only the host can resume the shared fight. A phone gets a filtered view, never this file.
import {gunzipSync, gzipSync} from 'node:zlib'

import {Array, DateTime, Result, Effect, FileSystem, MutableRef, Option, Path, Schema, String, Predicate} from 'effect'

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

export function archive(lobby: Lobby) {
	const page = new Float64Array(lobby.game.size)
	lobby.game.save(page)
	const bytes = Buffer.alloc(page.byteLength + KEY_BYTES * FRIENDS)
	bytes.set(new Uint8Array(page.buffer))
	Array.forEach(lobby.seats, (seat, slot) => {
		if (seat.played) bytes.write(seat.key, page.byteLength + slot * KEY_BYTES, KEY_BYTES, 'ascii')
	})
	return gzipSync(bytes, {level: 1})
}

export function readLobby(land: () => Land, bytes: Uint8Array) {
	const game = new Game(land())
	const page = new Float64Array(game.size)
	const length = page.byteLength + KEY_BYTES * FRIENDS
	const unpacked = Option.getOrUndefined(Option.liftThrowable(() => gunzipSync(bytes, {maxOutputLength: length}))())
	if (Predicate.isUndefined(unpacked) || unpacked.byteLength !== length) return Option.none<Lobby>()
	new Uint8Array(page.buffer).set(unpacked.subarray(0, page.byteLength))
	const tick = page[0] ?? -1
	if (tick !== Math.floor(tick) || tick < 0 || tick >= LAST_CLOCK || !game.load(page)) return Option.none<Lobby>()
	game.m.recover(page)
	game.read()
	const lobby = new Lobby(game, new Game(land()))
	Array.forEach(lobby.seats, (seat, slot) => {
		if (game.m.on[slot] !== 1) return
		const offset = page.byteLength + slot * KEY_BYTES
		const key = String.replace(unpacked.toString('ascii', offset, offset + KEY_BYTES), /\0+$/u, '')
		if (Schema.is(SeatKey)(key)) seat.keepFor(key, lobby.clock)
		else game.leave(slot)
	})
	return Option.some(lobby)
}

function fresh(land: () => Land) {
	const game = new Game(land())
	game.start(0)
	return new Lobby(game, new Game(land()))
}

const restore = Effect.fnUntraced(function* (land: () => Land, file: string) {
	const fs = yield* FileSystem.FileSystem
	const saved = yield* Effect.result(fs.readFile(file))
	if (Result.isSuccess(saved)) {
		const loaded = readLobby(land, saved.success)
		if (Option.isSome(loaded)) return {lobby: loaded.value, writable: true}
	} else if (Predicate.isTagged(saved.failure.reason, 'NotFound')) {
		return {lobby: fresh(land), writable: true}
	}

	// Never replace a checkpoint we could not read, even when moving it aside fails.
	const aside = `${file}.damaged-${DateTime.formatIso(yield* DateTime.now)}`
	const writable = yield* Effect.isSuccess(fs.rename(file, aside))
	yield* Effect.logWarning(
		writable
			? 'Unreadable Signal checkpoint moved aside; starting a new world'
			: 'Unreadable Signal checkpoint left in place; saving disabled'
	)
	return {lobby: fresh(land), writable}
})

export const openWorld = Effect.fn('Signal.openWorld')(function* (land: () => Land) {
	const fs = yield* FileSystem.FileSystem
	const file = (yield* Path.Path).join(yield* dataDirectory, 'world.gz')
	const restored = yield* restore(land, file)
	const lobby = restored.lobby
	if (!restored.writable) return lobby
	const written = MutableRef.make(lobby.clock)
	const save = Effect.gen(function* () {
		// Capture the step before yielding: the clock advances during both disk writes.
		if (lobby.clock === written.current) return false
		const snapshot = {at: lobby.clock, data: archive(lobby)}
		yield* fs.writeFile(`${file}.next`, snapshot.data, {mode: 0o600})
		yield* fs.rename(`${file}.next`, file)
		written.current = snapshot.at
		return true
	})
	yield* Effect.addFinalizer(() => Effect.ignore(save, {log: 'Warn', message: 'Last Signal checkpoint failed'}))
	yield* everySoOften('Signal.checkpoint', {every: '1 second', failed: 'Signal checkpoint failed'}, save)
	return lobby
})
