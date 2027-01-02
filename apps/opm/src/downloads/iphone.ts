import {
	Array,
	DateTime,
	Deferred,
	Effect,
	Fiber,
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

type InFlight = {
	readonly clearedAt: number
	readonly deferred: Deferred.Deferred<string, PageDeviceError>
	readonly fiber: MutableRef.MutableRef<Option.Option<Fiber.Fiber<boolean>>>
	readonly promote: MutableRef.MutableRef<Option.Option<() => void>>
	readonly promoted: MutableRef.MutableRef<boolean>
	readonly waiters: MutableRef.MutableRef<number>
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
	const inFlight = MutableHashMap.empty<string, InFlight>()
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

	const fetchFile = Effect.fnUntraced(function* (
		target: {readonly dir: Directory; readonly file: File; readonly name: string; readonly src: string},
		before: number
	) {
		if (MutableRef.get(cleared) !== before) {
			return yield* PageDeviceError.make({cause: 'The sign-in ended.', refused: false})
		}
		if (target.file.exists) return target.file.uri
		yield* onDisk(() => target.dir.create({idempotent: true, intermediates: true}))
		const part = yield* onDisk(() => new File(target.dir, `${target.name}.${before}.tmp`))
		yield* Effect.tryPromise({
			catch: cause => PageDeviceError.make({cause, refused: Predicate.isError(cause) && REFUSED.test(cause.message)}),
			try: signal => File.downloadFileAsync(target.src, part, {idempotent: true, signal})
		})
		// The pages were cleared while this one was on its way: drop only this generation's temp file.
		if (MutableRef.get(cleared) !== before) {
			yield* Effect.ignore(
				onDisk(() => {
					if (part.exists) part.delete()
				}),
				{log: 'Warn'}
			)
			return yield* PageDeviceError.make({cause: 'The sign-in ended.', refused: false})
		}
		yield* onDisk(() => {
			if (target.file.exists) {
				if (part.exists) part.delete()
			} else {
				part.moveSync(target.file)
			}
		})
		Queue.offerUnsafe(pruneQueue, undefined)
		return target.file.uri
	})

	function removeIfCurrent(key: string, entry: InFlight) {
		if (
			pipe(
				inFlight,
				MutableHashMap.get(key),
				Option.exists(current => current === entry)
			)
		) {
			MutableHashMap.remove(inFlight, key)
		}
	}

	function releaseWaiter(key: string, entry: InFlight) {
		if (MutableRef.decrementAndGet(entry.waiters) > 0) return Effect.void
		removeIfCurrent(key, entry)
		return Option.match(MutableRef.get(entry.fiber), {
			onNone: () => Effect.void,
			onSome: fiber => Fiber.interrupt(fiber)
		})
	}

	return PageDevice.of({
		drop: Effect.fnUntraced(function* (uri: string) {
			yield* Effect.ignore(
				onDisk(() => new File(uri).delete()),
				{log: 'Warn'}
			)
		}),
		open: Effect.fnUntraced(function* (page: PageRequest, options: {readonly background: boolean}) {
			const before = MutableRef.get(cleared)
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
			if (file.exists && MutableRef.get(cleared) === before) return file.uri

			const key = `${folder}/${name}`
			const existing = Option.getOrUndefined(
				pipe(
					inFlight,
					MutableHashMap.get(key),
					Option.filter(entry => entry.clearedAt === before)
				)
			)
			if (Predicate.isNotUndefined(existing)) {
				MutableRef.increment(existing.waiters)
				if (!options.background) {
					MutableRef.set(existing.promoted, true)
					Option.map(MutableRef.get(existing.promote), fn => fn())
				}
				return yield* Effect.ensuring(
					Deferred.await(existing.deferred),
					Effect.suspend(() => releaseWaiter(key, existing))
				)
			}

			const entry: InFlight = {
				clearedAt: before,
				deferred: Deferred.makeUnsafe<string, PageDeviceError>(),
				fiber: MutableRef.make(Option.none<Fiber.Fiber<boolean>>()),
				promote: MutableRef.make(Option.none<() => void>()),
				promoted: MutableRef.make(!options.background),
				waiters: MutableRef.make(1)
			}
			MutableHashMap.set(inFlight, key, entry)
			const fiber = yield* Effect.forkIn(
				gate
					.run(
						Effect.timeoutOrElse(fetchFile({dir, file, name, src: page.src}, before), {
							duration: '90 seconds',
							orElse: () => Effect.fail(PageDeviceError.make({cause: 'The page timed out.', refused: false}))
						}),
						{
							background: options.background,
							onWaiter: fn => {
								MutableRef.set(entry.promote, Option.some(fn))
								if (MutableRef.get(entry.promoted)) fn()
							}
						}
					)
					.pipe(
						Effect.exit,
						Effect.flatMap(exit => {
							removeIfCurrent(key, entry)
							return Deferred.done(entry.deferred, exit)
						})
					),
				scope
			)
			MutableRef.set(entry.fiber, Option.some(fiber))
			return yield* Effect.ensuring(
				Deferred.await(entry.deferred),
				Effect.suspend(() => releaseWaiter(key, entry))
			)
		})
	})
})
