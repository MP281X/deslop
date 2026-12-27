import {Array, Effect, Filter, MutableRef, Number, Order, Predicate, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import type {Directory} from 'expo-file-system'
import {File} from 'expo-file-system'

import {SnapshotError} from '@deslop/runtime/client/snapshot'

import {PageDevice, PageDeviceError} from '#chapters/shared.ts'

// What the pages kept on this iPhone may take when a launch starts: so much together, and so many.
const LIMITS = {bytes: 512 * 1024 * 1024, files: 512}

// The host says there is no such page: Expo names the status only in its message.
const REFUSED = /response has status (?:404|410)\b/u

function onDisk<A>(use: () => A) {
	return Effect.try({catch: cause => PageDeviceError.make({cause, refused: false}), try: use})
}

// Signing out drops every page. The folder stays, as it is marked to be left out of backups.
export const clearPages = Effect.fn('Downloads.clearPages')(function* (root: Directory) {
	yield* Effect.try({
		catch: cause => SnapshotError.make({cause}),
		try: () => {
			if (root.exists) Array.forEach(root.list(), item => item.delete())
		}
	})
})

// A page is kept under its own address, so one replaced by another is never drawn. It is whole once it is there, as the system moves it in only when it has all of it.
export const pageDevice = Effect.fn('Downloads.pageDevice')(function* (
	root: Directory,
	cleared: MutableRef.MutableRef<number>
) {
	const digest = yield* Digest.Digest
	// Once per launch, with the first page rather than at the start: the pages kept longest go when there are too many. Folders are an older version's.
	const tidied = yield* pipe(
		onDisk(() => {
			const [files, folders] = Array.partition(
				root.exists ? root.list() : [],
				Filter.fromPredicate(item => item instanceof File)
			)
			Array.forEach(folders, folder => folder.delete())
			pipe(
				files,
				Array.sortWith(file => file.lastModified ?? 0, Order.flip(Order.Number)),
				Array.reduce({bytes: 0, files: 0}, (kept, file) => {
					const next = {bytes: kept.bytes + file.size, files: Number.increment(kept.files)}
					if (next.bytes > LIMITS.bytes || next.files > LIMITS.files) file.delete()
					return next
				})
			)
		}),
		Effect.ignore({log: 'Warn', message: 'Could not tidy the kept pages'}),
		Effect.cached
	)
	return PageDevice.of({
		drop: Effect.fnUntraced(function* (uri: string) {
			yield* Effect.ignore(
				onDisk(() => new File(uri).delete()),
				{log: 'Warn'}
			)
		}),
		open: Effect.fnUntraced(function* (src: string) {
			yield* tidied
			// Use the full address, including its query. The prefix cannot occur in a legacy filename.
			const name = `+${yield* digest.digestHex(Digest.md5, new TextEncoder().encode(src))}`
			const file = yield* onDisk(() => new File(root, name))
			if (file.exists) return file.uri
			const before = MutableRef.get(cleared)
			yield* Effect.tryPromise({
				catch: cause => PageDeviceError.make({cause, refused: Predicate.isError(cause) && REFUSED.test(cause.message)}),
				try: signal => File.downloadFileAsync(src, file, {idempotent: true, signal})
			})
			// The pages were cleared while this one was on its way.
			if (MutableRef.get(cleared) !== before) {
				yield* onDisk(() => file.delete())
				return yield* PageDeviceError.make({cause: 'The sign-in ended.', refused: false})
			}
			return file.uri
		})
	})
})
