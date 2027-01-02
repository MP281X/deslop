import {
	Array,
	DateTime,
	Deferred,
	Effect,
	Function,
	HashSet,
	MutableHashMap,
	MutableHashSet,
	MutableRef,
	Number,
	Option,
	Predicate,
	Queue,
	Stream,
	String,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Directory, File} from 'expo-file-system'

import {SnapshotError} from '@deslop/runtime/client/snapshot'

import {chapterFolder, chaptersToDrop, makePriorityGate} from './screen.ts'

import {PageDevice, PageDeviceError} from '#chapters/shared.ts'
import type {PageRequest} from '#chapters/shared.ts'

// Disk budget for offline chapters: kept or dropped as whole chapters, matching SavedChapters' 24 manifests.
const LIMITS = {bytes: 512 * 1024 * 1024, chapters: 24}

// Low network concurrency: background fill takes at most 2, leaving a slot free for foreground page turns.
const CONCURRENCY = 3

// Marker file inside each chapter folder recording when the chapter was last opened.
const SEEN = '.seen'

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

function chapterEntry(item: Directory, seen: MutableHashMap.MutableHashMap<string, number>) {
	const marker = new File(item, SEEN)
	const used = pipe(
		MutableHashMap.get(seen, item.name),
		Option.getOrElse(Function.constant(0)),
		Number.max(marker.exists ? (marker.lastModified ?? 0) : 0),
		Number.max(item.info().modificationTime ?? 0)
	)
	return {bytes: item.size ?? 0, dir: item, name: item.name, used}
}

// Each chapter is kept in its own folder under `root`, and each page under its address hash.
// Opening a page never waits for pruning; pruning runs in the background and drops whole chapters.
export const pageDevice = Effect.fn('Downloads.pageDevice')(function* (
	root: Directory,
	cleared: MutableRef.MutableRef<number>
) {
	const digest = yield* Digest.Digest
	const scope = yield* Effect.scope
	const gate = makePriorityGate(CONCURRENCY)
	const inFlight = MutableHashMap.empty<string, Deferred.Deferred<string, PageDeviceError>>()
	const seen = MutableHashMap.empty<string, number>()
	const dirtySeen = MutableHashSet.empty<string>()
	const pruneQueue = yield* Queue.sliding<void>(1)

	const prune = Effect.ignore(
		onDisk(() => {
			const before = MutableRef.get(cleared)
			if (!root.exists) return
			Array.forEach(Array.fromIterable(dirtySeen), folder => {
				const dir = new Directory(root, folder)
				if (dir.exists) new File(dir, SEEN).create({overwrite: true})
			})
			MutableHashSet.clear(dirtySeen)
			if (MutableRef.get(cleared) !== before) return
			const chapters = Array.flatMap(root.list(), item => {
				if (item instanceof File) {
					// Remove legacy flat page files so every cached page lives inside a whole-chapter folder.
					item.delete()
					return []
				}
				return [chapterEntry(item, seen)]
			})
			if (MutableRef.get(cleared) !== before) return
			// Protect the most recently opened chapter so an active read is never evicted mid-session.
			const latest = Array.reduce(Array.fromIterable(seen), {name: '', time: 0}, (best, entry) =>
				entry[1] > best.time ? {name: entry[0], time: entry[1]} : best
			)
			const active = String.isEmpty(latest.name) ? HashSet.empty<string>() : HashSet.make(latest.name)
			const dropped = HashSet.fromIterable(chaptersToDrop(chapters, LIMITS, active))
			Array.forEach(chapters, chapter => {
				if (!HashSet.has(dropped, chapter.name)) return
				chapter.dir.delete()
				MutableHashMap.remove(seen, chapter.name)
			})
		}),
		{log: 'Warn', message: 'Could not tidy the kept chapters'}
	)

	// Prune off the opening path: once shortly after launch, and again after downloads settle.
	yield* Effect.sleep('5 seconds').pipe(Effect.andThen(prune), Effect.forkScoped)
	yield* Stream.fromQueue(pruneQueue).pipe(
		Stream.debounce('5 seconds'),
		Stream.runForEach(() => prune),
		Effect.forkScoped
	)

	const fetchFile = Effect.fnUntraced(function* (dir: Directory, file: File, src: string) {
		if (file.exists) return file.uri
		const before = MutableRef.get(cleared)
		yield* onDisk(() => dir.create({idempotent: true, intermediates: true}))
		yield* Effect.tryPromise({
			catch: cause => PageDeviceError.make({cause, refused: Predicate.isError(cause) && REFUSED.test(cause.message)}),
			try: signal => File.downloadFileAsync(src, file, {idempotent: true, signal})
		})
		// The pages were cleared while this one was on its way.
		if (MutableRef.get(cleared) !== before) {
			yield* onDisk(() => file.delete())
			return yield* PageDeviceError.make({cause: 'The sign-in ended.', refused: false})
		}
		Queue.offerUnsafe(pruneQueue, undefined)
		return file.uri
	})

	return PageDevice.of({
		drop: Effect.fnUntraced(function* (uri: string) {
			yield* Effect.ignore(
				onDisk(() => new File(uri).delete()),
				{log: 'Warn'}
			)
		}),
		open: Effect.fnUntraced(function* (page: PageRequest, options: {readonly background: boolean}) {
			const folder = chapterFolder(page.chapter)
			const name = `+${yield* digest.digestHex(Digest.md5, new TextEncoder().encode(page.src))}`
			const dir = yield* onDisk(() => new Directory(root, folder))
			const file = yield* onDisk(() => new File(dir, name))
			if (!options.background) {
				MutableHashMap.set(seen, folder, DateTime.toEpochMillis(yield* DateTime.now))
				if (!MutableHashSet.has(dirtySeen, folder)) {
					MutableHashSet.add(dirtySeen, folder)
					Queue.offerUnsafe(pruneQueue, undefined)
				}
			}
			// Fast path: already on disk, return immediately without touching the network gate or pruning.
			if (file.exists) return file.uri

			const key = `${folder}/${name}`
			const existing = MutableHashMap.get(inFlight, key)
			if (Option.isSome(existing)) return yield* Deferred.await(existing.value)

			const deferred = Deferred.makeUnsafe<string, PageDeviceError>()
			MutableHashMap.set(inFlight, key, deferred)
			yield* Effect.forkIn(
				gate.run(fetchFile(dir, file, page.src), options).pipe(
					Effect.exit,
					Effect.flatMap(exit => {
						MutableHashMap.remove(inFlight, key)
						return Deferred.done(deferred, exit)
					})
				),
				scope
			)
			return yield* Deferred.await(deferred)
		})
	})
})
