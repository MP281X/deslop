import {Array, Effect, Number, Option, Stream, Tuple} from 'effect'

import {ChildProcess} from 'effect/process'

import {AppError} from '#server/process.ts'

// How many bytes name a place in the old file.
const WORD = 8
// How many names there are, a prime.
const NAMES = 1_048_573

function namesOf(bytes: Uint8Array) {
	const words = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	return (at: number) => (words.getUint32(at) * 65_599 + words.getUint32(at + 4)) % NAMES
}

// Where in the old file stands the most of what follows at a place in the new one.
function finder(old: Uint8Array, next: Uint8Array) {
	// The first place of each name, and after each place the next one of the same name, all counted from one, so zero is none.
	const first = new Int32Array(NAMES)
	const after = new Int32Array(Number.increment(old.length))
	const [oldName, nextName] = [namesOf(old), namesOf(next)]
	const place = {at: Number.increment(old.length - WORD), tried: 0}
	while (place.at > 0) {
		const name = oldName(Number.decrement(place.at))
		after[place.at] = first[name] ?? 0
		first[name] = place.at
		place.at -= 1
	}
	return (at: number) => {
		const best = {from: 0, length: 0}
		place.at = first[nextName(at)] ?? 0
		place.tried = 0
		// Bytes that repeat all over a file, such as zeros, name thousands of places.
		while (place.at > 0 && place.tried < 16) {
			const from = Number.decrement(place.at)
			const run = {length: 0}
			while (at + run.length < next.length && old[from + run.length] === next[at + run.length]) run.length += 1
			if (run.length > best.length) {
				best.from = from
				best.length = run.length
			}
			place.at = after[place.at] ?? 0
			place.tried += 1
		}
		return best
	}
}

// Whole numbers as BSDIFF40 writes them: eight bytes each, the lowest first, the sign in the last.
function written(values: readonly number[]) {
	const view = new DataView(new ArrayBuffer(values.length * 8))
	Array.forEach(values, (value, index) => {
		view.setBigUint64(index * 8, BigInt(Math.abs(value)), true)
		if (value < 0) view.setUint8(index * 8 + 7, 0x80)
	})
	return new Uint8Array(view.buffer)
}

// What a patch says before it is packed. The new file is told as pieces of the old one: from `start` on it is the old one moved by `offset`, some of its bytes changed. Of each piece the patch says its length, that it adds no bytes, and how far the old file skips after it; and of every byte what it is more than the old one.
export function differences(old: Uint8Array, next: Uint8Array) {
	const find = finder(old, next)
	const pieces = [
		{offset: 0, start: 0},
		...Array.unfold({at: 0, offset: 0}, before => {
			const now = {at: before.at}
			while (now.at + WORD <= next.length) {
				const best = find(now.at)
				const same = {count: 0, step: 0}
				while (same.step < best.length) {
					same.count += old[now.at + same.step + before.offset] === next[now.at + same.step] ? 1 : 0
					same.step += 1
				}
				// A piece costs a few bytes itself, so it has to match more than going on as before does.
				if (best.length > same.count + WORD) {
					const offset = best.from - now.at
					return Option.some(Tuple.make({offset, start: now.at}, {at: now.at + best.length, offset}))
				}
				// Past what matched as before, so a long run is never searched again from each of its bytes.
				now.at += Number.max(same.count, 1)
			}
			return Option.none()
		})
	]
	const changed = Uint8Array.from(next)
	return {
		changed,
		steps: Array.flatMap(pieces, (piece, index) => {
			const following = pieces[Number.increment(index)] ?? {offset: piece.offset, start: next.length}
			const now = {at: piece.start}
			while (now.at < following.start) {
				changed[now.at] = (next[now.at] ?? 0) - (old[now.at + piece.offset] ?? 0)
				now.at += 1
			}
			return [following.start - piece.start, 0, following.offset - piece.offset]
		})
	}
}

const packed = Effect.fnUntraced(
	function* (bytes: Uint8Array) {
		const child = yield* ChildProcess.make('bzip2', ['-9c'], {
			forceKillAfter: '2 seconds',
			stderr: 'ignore',
			stdin: Stream.make(bytes)
		})
		const made = yield* Effect.all({bytes: Stream.mkUint8Array(child.stdout), code: child.exitCode}, {concurrency: 2})
		if (made.code !== 0) return yield* AppError.make({message: `bzip2 ended with ${made.code}`})
		return made.bytes
	},
	Effect.scoped,
	Effect.timeout('20 seconds')
)

// The new file as a BSDIFF40 patch of the old one, the form Expo's updater reads, packed by the host's bzip2.
export const patchOf = Effect.fn('IPhoneUpdate.patch')(function* (old: Uint8Array, next: Uint8Array) {
	const found = differences(old, next)
	const steps = yield* packed(written(found.steps))
	const changed = yield* packed(found.changed)
	yield* Effect.annotateCurrentSpan({'patch.bytes': changed.length + steps.length, 'patch.whole': next.length})
	return Uint8Array.from(
		Buffer.concat([
			new TextEncoder().encode('BSDIFF40'),
			written([steps.length, changed.length, next.length]),
			steps,
			changed,
			yield* packed(new Uint8Array())
		])
	)
})
