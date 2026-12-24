import {
	Array,
	DateTime,
	Effect,
	Function,
	HashSet,
	MutableHashMap,
	MutableHashSet,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Schema,
	Stream,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Directory, File} from 'expo-file-system'
import {fetch} from 'expo/fetch'

import {SnapshotError} from '@deslop/runtime/client/snapshot'

// What the pages kept on this iPhone may take: so much together, so much each, and so many.
const LIMITS = {bytes: 512 * 1024 * 1024, fileBytes: 32 * 1024 * 1024, files: 512}

export type Revision = {readonly accepts: (slot: number, src: string) => boolean; readonly stamp: string}
export type FileRequest = {
	readonly group: string
	readonly name: (type: string) => string
	readonly slot: number
	readonly src: string
}
type OpenFile = {readonly current: () => boolean; readonly source: File; readonly stored: File}

export class CompletedFileError extends Schema.TaggedError<CompletedFileError, {readonly brand: unique symbol}>()(
	'CompletedFileError',
	{cause: Schema.Defect(), network: Schema.Boolean}
) {}

function erase(path: {delete: () => void; exists: boolean}) {
	if (path.exists) path.delete()
}

function list(dir: Directory) {
	if (!dir.exists) return []
	return dir.list()
}

function write(file: File, text: string) {
	if (!file.exists) file.create({intermediates: true})
	file.writeSync(text)
}

function folders(prefix: string) {
	return (dir: Directory) =>
		Array.filter(
			list(dir),
			(entry): entry is Directory => entry instanceof Directory && String.startsWith(entry.name, prefix)
		)
}

function savedFiles(prefix: string) {
	return (dir: Directory) =>
		Array.flatMap(folders(prefix)(dir), entry =>
			Array.filter(list(entry), (file): file is File => file instanceof File)
		)
}

function fileError(cause: unknown) {
	return CompletedFileError.make({cause, network: false})
}

function fileDisk<A>(use: () => A) {
	return Effect.try({catch: fileError, try: use})
}

function networkError(cause: unknown) {
	return CompletedFileError.make({cause, network: true})
}

const download = Effect.fnUntraced(function* (request: FileRequest, directory: Directory) {
	const response = yield* Effect.tryPromise({
		catch: networkError,
		try: signal =>
			fetch(request.src, {
				credentials: 'omit',
				headers: {'accept-encoding': 'identity', 'cache-control': 'no-store, no-cache'},
				signal
			})
	})
	const length = response.headers.get('content-length')
	const expected = Option.flatMap(Option.fromNullOr(length), Schema.decodeOption(Schema.FiniteFromString))
	const body = response.body
	if (Predicate.isNull(body)) return yield* fileError('The server did not send a body.')
	const result = yield* Effect.acquireUseRelease(
		// Once the file opens the stream owns cancellation.
		Effect.onError(
			response.status !== 200 ||
				(Predicate.isNotNull(length) && !Option.exists(expected, size => size > 0 && size <= LIMITS.fileBytes))
				? Effect.fail(fileError('The server did not send a whole file.'))
				: fileDisk(() => {
						const file = new File(
							directory,
							request.name(String.split(response.headers.get('content-type') ?? '', ';')[0])
						)
						file.create()
						return {file, writer: file.open()}
					}),
			() => Effect.ignore(Effect.tryPromise({catch: networkError, try: () => body.cancel()}), {log: 'Warn'})
		),
		opened =>
			Stream.fromReadableStream({evaluate: Function.constant(body), onError: networkError}).pipe(
				Stream.runFoldEffect(Function.constant(0), (size, bytes) => {
					const total = size + bytes.byteLength
					if (total > LIMITS.fileBytes) return Effect.fail(fileError('The file is too large.'))
					return Effect.as(Effect.tryPromise({catch: fileError, try: () => opened.writer.writeBytes(bytes)}), total)
				}),
				Effect.map(size => ({file: opened.file, size}))
			),
		opened => fileDisk(() => opened.writer.close())
	)
	if (result.size === 0 || Option.exists(expected, bytes => result.size !== bytes)) {
		return yield* fileError('The file is incomplete.')
	}
	return result.file
})

function access<A>(use: () => A) {
	return Effect.try({catch: cause => SnapshotError.make({cause}), try: use})
}

// What retention knows about one published file, so a new page never rescans the folder.
type Indexed = {
	readonly dir: Directory
	readonly group: string
	readonly modified: number
	readonly size: number
	readonly uri: string
}

// The files belong to the snapshot epoch they were saved under: a new epoch drops them, and `clear` drops them on revocation.
export function completedFiles(root: Directory, epochFile: File) {
	const files = new Directory(root, 'pages')
	const stages = new Directory(root, 'stages')
	const binding = new File(root, 'epoch')
	function epoch() {
		if (epochFile.exists) return epochFile.textSync()
		return undefined
	}
	const active = MutableHashMap.empty<string, OpenFile>()
	const groups = MutableHashMap.empty<string, Revision>()
	// Page lists whose folder was checked against their stamp on disk, which happens on first open rather than at launch.
	const checked = MutableHashSet.empty<string>()
	// Built on the first published page rather than at launch.
	const index = MutableRef.make(Option.none<MutableHashMap.MutableHashMap<string, Indexed>>())
	const bound = MutableRef.make(Option.none<string>())

	function unindex(drop: (entry: Indexed) => boolean) {
		const saved = Option.getOrUndefined(MutableRef.get(index))
		if (Predicate.isUndefined(saved)) return
		pipe(
			MutableHashMap.values(saved),
			Array.fromIterable,
			Array.forEach(entry => {
				if (drop(entry)) MutableHashMap.remove(saved, entry.uri)
			})
		)
	}
	function eraseGroup(name: string) {
		unindex(entry => entry.group === name)
		erase(new Directory(files, name))
	}
	function eraseAll() {
		erase(files)
		erase(stages)
		erase(binding)
		MutableRef.set(index, Option.some(MutableHashMap.empty()))
		MutableRef.set(bound, Option.none())
		MutableHashSet.clear(checked)
	}
	// One read per epoch: a folder saved under another epoch is dropped before anything is served from or added to it.
	function bind(stamp: string) {
		if (Option.contains(MutableRef.get(bound), stamp)) return
		if (!binding.exists || binding.textSync() !== stamp) {
			eraseAll()
			write(binding, stamp)
		}
		MutableRef.set(bound, Option.some(stamp))
	}

	// A published file's entry: its own folder, inside its page list's folder.
	function indexed(now: number) {
		return (file: File) => {
			const entry: Indexed = {
				dir: file.parentDirectory,
				group: file.parentDirectory.parentDirectory.name,
				modified: file.lastModified ?? now,
				size: file.size,
				uri: file.uri
			}
			return Tuple.make(file.uri, entry)
		}
	}

	const existing = Effect.fnUntraced(function* (dir: Directory, prefix: string) {
		const file = yield* fileDisk(() => savedFiles(prefix)(dir)[0])
		if (Predicate.isUndefined(file)) return Option.none<File>()
		const digest = yield* Effect.option(Effect.tryPromise({catch: fileError, try: () => file.digest('MD5')}))
		if (
			file.size > 0 &&
			file.size <= LIMITS.fileBytes &&
			Option.exists(digest, hash => file.parentDirectory.name === `${prefix}${hash}`)
		) {
			return Option.some(file)
		}
		yield* fileDisk(() => {
			unindex(entry => entry.uri === file.uri)
			erase(file.parentDirectory)
		})
		return Option.none<File>()
	})

	const decoded = Effect.fnUntraced(function* (uri: string, options: {readonly success: boolean}) {
		const now = DateTime.toEpochMillis(yield* DateTime.now)
		yield* fileDisk(() => {
			const opened = Option.getOrUndefined(MutableHashMap.get(active, uri))
			if (Predicate.isUndefined(opened) || !opened.current()) return
			if (!options.success) {
				unindex(entry => entry.uri === opened.stored.uri)
				erase(opened.stored.parentDirectory)
				return
			}
			if (opened.source.uri === opened.stored.uri || opened.stored.exists) return
			const stamp = epoch()
			if (Predicate.isUndefined(stamp)) return
			bind(stamp)
			const saved = Option.getOrElse(MutableRef.get(index), () => {
				const built = pipe(
					folders('')(files),
					Array.flatMap(savedFiles('')),
					Array.map(indexed(0)),
					MutableHashMap.fromIterable
				)
				MutableRef.set(index, Option.some(built))
				return built
			})
			// Publish only after transfer EOF and acceptance by the caller.
			opened.stored.parentDirectory.create({idempotent: true, intermediates: true})
			opened.source.copySync(opened.stored)
			MutableHashMap.set(saved, ...indexed(now)(opened.stored))

			const pinned = pipe(
				MutableHashMap.values(active),
				Array.fromIterable,
				Array.map(entry => entry.stored.uri),
				HashSet.fromIterable
			)
			pipe(
				Array.fromIterable(MutableHashMap.values(saved)),
				Array.sortWith(Struct.get('modified'), Order.flip(Order.Number)),
				Array.reduce({bytes: 0, files: 0}, (kept, entry) => {
					const next = {bytes: kept.bytes + entry.size, files: Number.increment(kept.files)}
					if ((next.bytes > LIMITS.bytes || next.files > LIMITS.files) && !HashSet.has(pinned, entry.uri)) {
						MutableHashMap.remove(saved, entry.uri)
						erase(entry.dir)
						return kept
					}
					return next
				})
			)
		})
	})

	return {
		clear: access(() => {
			MutableHashMap.clear(groups)
			MutableHashMap.clear(active)
			eraseAll()
		}),
		decoded,
		prepare: Effect.ignore(
			access(() => {
				erase(stages)
				const stamp = epoch()
				if (Predicate.isUndefined(stamp)) eraseAll()
				else bind(stamp)
			}),
			{log: 'Warn'}
		),
		read: (uri: string) => new File(uri).base64(),
		// Page lists only change memory here, so restoring the saved ones costs nothing before the first screen.
		revise: (key: string, revised: Option.Option<Revision>) =>
			Option.match(revised, {
				onNone: () => {
					MutableHashMap.remove(groups, key)
					MutableHashSet.remove(checked, key)
					return fileDisk(() => eraseGroup(encodeURIComponent(key)))
				},
				onSome: revision =>
					Effect.sync(() => {
						if (
							pipe(MutableHashMap.get(groups, key), Option.map(Struct.get('stamp')), Option.contains(revision.stamp))
						) {
							return
						}
						MutableHashMap.set(groups, key, revision)
						MutableHashSet.remove(checked, key)
					})
			}),
		stage: (id: number) => {
			const dir = new Directory(stages, `${id}`)
			const mounted = MutableRef.make(true)
			const opened = MutableRef.make(Option.none<string>())
			return {
				open: Effect.fnUntraced(function* (request: FileRequest) {
					const stamp = yield* fileDisk(epoch)
					const group = Option.getOrUndefined(MutableHashMap.get(groups, request.group))
					function current() {
						return (
							MutableRef.get(mounted) &&
							epoch() === stamp &&
							Option.getOrUndefined(MutableHashMap.get(groups, request.group)) === group
						)
					}
					if (Predicate.isNotUndefined(group) && !group.accepts(request.slot, request.src)) {
						return yield* fileError('The file group changed.')
					}
					const name = encodeURIComponent(request.group)
					const collection = new Directory(files, name)
					const prefix = `p-${request.slot}-`
					if (Predicate.isNotUndefined(stamp) && Predicate.isNotUndefined(group)) {
						// The first open of a page list drops pages saved for another revision of it.
						yield* fileDisk(() => {
							bind(stamp)
							if (MutableHashSet.has(checked, request.group)) return
							const marker = new File(collection, 'manifest')
							if (!marker.exists || marker.textSync() !== group.stamp) {
								eraseGroup(name)
								write(marker, group.stamp)
							}
							MutableHashSet.add(checked, request.group)
						})
						const cached = yield* Effect.map(existing(collection, prefix), Option.getOrUndefined)
						if (!(yield* fileDisk(current))) return yield* fileError('The file group changed.')
						if (Predicate.isNotUndefined(cached)) {
							MutableRef.set(opened, Option.some(cached.uri))
							MutableHashMap.set(active, cached.uri, {current, source: cached, stored: cached})
							return cached.uri
						}
					}
					yield* fileDisk(() => dir.create({intermediates: true}))
					const source = yield* download(request, dir)
					const digest = yield* Predicate.isUndefined(stamp) || Predicate.isUndefined(group)
						? Effect.succeed(Option.none<string>())
						: Effect.option(Effect.tryPromise({catch: fileError, try: () => source.digest('MD5')}))
					if (!(yield* fileDisk(current))) return yield* fileError('The file group changed.')
					if (Option.isSome(digest)) {
						MutableHashMap.set(active, source.uri, {
							current,
							source,
							stored: new File(collection, `${prefix}${digest.value}`, source.name)
						})
					}
					MutableRef.set(opened, Option.some(source.uri))
					return source.uri
				}),
				remove: () => {
					MutableRef.set(mounted, false)
					Option.match(MutableRef.get(opened), {
						onNone: Function.constVoid,
						onSome: uri => {
							MutableHashMap.remove(active, uri)
						}
					})
					erase(dir)
				}
			}
		}
	}
}

export type CompletedFiles = ReturnType<typeof completedFiles>
