import {Effect, MutableHashMap, MutableList, MutableRef, Number, Option, Predicate} from 'effect'

import {Digest} from 'effect/crypto'

import {keyedLock} from '@deslop/runtime/shared/keyed-lock'

import type {Image} from './contract.ts'

import type {MediaError} from '#media/contract.ts'

const VIEW_BYTES = 32 * 1024 * 1024
// Bound key and queue overhead even for tiny icons.
const VIEW_COUNT = 512

// Only this owner's recent WebPs, never originals. A restart (including any change of
// encoder settings) drops them. Always read the current authorized bytes before reuse.
export const noteViews = Effect.fnUntraced(function* (make: (image: Image) => Effect.Effect<Uint8Array, MediaError>) {
	const digest = yield* Digest.Digest
	const drawing = yield* keyedLock<string>()
	const copies = MutableHashMap.empty<string, Uint8Array>()
	const order = MutableList.make<{key: string; size: number}>()
	const used = MutableRef.make(0)
	const draw = Effect.fnUntraced(function* (key: string, image: Image) {
		const kept = Option.getOrUndefined(MutableHashMap.get(copies, key))
		if (Predicate.isNotUndefined(kept)) return kept
		const bytes = yield* make(image)
		if (bytes.byteLength > VIEW_BYTES) return bytes
		while (order.length >= VIEW_COUNT || MutableRef.get(used) + bytes.byteLength > VIEW_BYTES) {
			const oldest = MutableList.take(order)
			if (oldest === MutableList.Empty) break
			MutableHashMap.remove(copies, oldest.key)
			MutableRef.update(used, Number.subtract(oldest.size))
		}
		MutableHashMap.set(copies, key, bytes)
		MutableList.append(order, {key, size: bytes.byteLength})
		MutableRef.update(used, Number.sum(bytes.byteLength))
		return bytes
	})
	return Effect.fnUntraced(function* (image: Image) {
		const key = yield* digest.digestHex(Digest.sha256, image.bytes)
		return yield* drawing(key, draw(key, image))
	})
})
