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

import {fetch} from 'expo/fetch'

import {SnapshotError} from '#client/snapshot.ts'

export type Writer = {readonly close: () => void; readonly writeBytes: (bytes: Uint8Array) => PromiseLike<void>}
// Expo's File, as its own declarations type it.
export declare type StoredFile<F, D> = {
	readonly base64: () => PromiseLike<string>
	readonly copySync: (destination: F) => void
	readonly create: (options?: {intermediates: boolean}) => void
	readonly delete: () => void
	readonly digest: (algorithm: 'MD5') => PromiseLike<string>
	readonly exists: boolean
	readonly lastModified: number | null
	readonly name: string
	readonly open: () => Writer
	readonly parentDirectory: D
	readonly size: number
	readonly textSync: () => string
	readonly uri: string
	readonly writeSync: (text: string) => void
}
export type DirectoryTree<F, D> = {
	readonly create: (options: {idempotent?: true; intermediates: true}) => void
	readonly delete: () => void
	readonly exists: boolean
	readonly list: () => (F | D)[]
	readonly name: string
	readonly parentDirectory: D
}
export type FileHost<F, D> = {
	readonly Directory: new (root: D, ...parts: string[]) => D
	readonly File: new (...parts: (D | string)[]) => F
	readonly folder: string
	readonly root: D
}
export type Limits = {readonly bytes: number; readonly fileBytes: number; readonly files: number}
export type Revision = {readonly accepts: (slot: number, src: string) => boolean; readonly stamp: string}
export type FileRequest = {
	readonly group: string
	readonly name: (type: string) => string
	readonly slot: number
	readonly src: string
}
type OpenFile<F> = {readonly current: () => boolean; readonly source: F; readonly stored: F}

export class CompletedFileError extends Schema.TaggedError<CompletedFileError, {readonly brand: unique symbol}>()(
	'CompletedFileError',
	{cause: Schema.Defect(), network: Schema.Boolean}
) {}

function erase(path: {delete: () => void; exists: boolean}) {
	if (path.exists) path.delete()
}

function list<F, D>(dir: DirectoryTree<F, D>) {
	if (!dir.exists) return []
	return dir.list()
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

const download = Effect.fnUntraced(function* <F extends StoredFile<F, D>, D>(
	request: FileRequest,
	directory: D,
	File: FileHost<F, D>['File'],
	limit: number
) {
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
				(Predicate.isNotNull(length) && !Option.exists(expected, size => size > 0 && size <= limit))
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
					if (total > limit) return Effect.fail(fileError('The file is too large.'))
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
type Indexed<D> = {
	readonly dir: D
	readonly group: string
	readonly modified: number
	readonly size: number
	readonly uri: string
}

// The files belong to the snapshot epoch they were saved under: a new epoch drops them, and `clear` drops them on revocation.
export function completedFiles<F extends StoredFile<F, D>, D extends DirectoryTree<F, D>>(
	host: FileHost<F, D> & {readonly epoch: F},
	limits: Limits
) {
	const files = new host.Directory(host.root, host.folder)
	const stages = new host.Directory(host.root, 'stages')
	const binding = new host.File(host.root, 'epoch')
	function write(file: F, text: string) {
		if (!file.exists) file.create({intermediates: true})
		file.writeSync(text)
	}
	function epoch() {
		if (host.epoch.exists) return host.epoch.textSync()
		return undefined
	}
	const active = MutableHashMap.empty<string, OpenFile<F>>()
	const groups = MutableHashMap.empty<string, Revision>()
	// Page lists whose folder was checked against their stamp on disk, which happens on first open rather than at launch.
	const checked = MutableHashSet.empty<string>()
	// Built on the first published page rather than at launch.
	const index = MutableRef.make(Option.none<MutableHashMap.MutableHashMap<string, Indexed<D>>>())
	const bound = MutableRef.make(Option.none<string>())

	function unindex(drop: (entry: Indexed<D>) => boolean) {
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
		erase(new host.Directory(files, name))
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
		return (file: F) => {
			const entry: Indexed<D> = {
				dir: file.parentDirectory,
				group: file.parentDirectory.parentDirectory.name,
				modified: file.lastModified ?? now,
				size: file.size,
				uri: file.uri
			}
			return Tuple.make(file.uri, entry)
		}
	}
	function folders(prefix: string) {
		return (dir: D) =>
			Array.filter(
				list(dir),
				(entry): entry is D => entry instanceof host.Directory && String.startsWith(entry.name, prefix)
			)
	}
	function savedFiles(prefix: string) {
		return (dir: D) =>
			Array.flatMap(folders(prefix)(dir), entry =>
				Array.filter(list(entry), (file): file is F => file instanceof host.File)
			)
	}

	const existing = Effect.fnUntraced(function* (dir: D, prefix: string) {
		const file = yield* fileDisk(() => savedFiles(prefix)(dir)[0])
		if (Predicate.isUndefined(file)) return Option.none<F>()
		const digest = yield* Effect.option(Effect.tryPromise({catch: fileError, try: () => file.digest('MD5')}))
		if (
			file.size > 0 &&
			file.size <= limits.fileBytes &&
			Option.exists(digest, hash => file.parentDirectory.name === `${prefix}${hash}`)
		) {
			return Option.some(file)
		}
		yield* fileDisk(() => {
			unindex(entry => entry.uri === file.uri)
			erase(file.parentDirectory)
		})
		return Option.none<F>()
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
					if ((next.bytes > limits.bytes || next.files > limits.files) && !HashSet.has(pinned, entry.uri)) {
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
		read: (uri: string) => new host.File(uri).base64(),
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
			const dir = new host.Directory(stages, `${id}`)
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
					const collection = new host.Directory(files, name)
					const prefix = `p-${request.slot}-`
					if (Predicate.isNotUndefined(stamp) && Predicate.isNotUndefined(group)) {
						// The first open of a page list drops pages saved for another revision of it.
						yield* fileDisk(() => {
							bind(stamp)
							if (MutableHashSet.has(checked, request.group)) return
							const marker = new host.File(collection, 'manifest')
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
					const source = yield* download(request, dir, host.File, limits.fileBytes)
					const digest = yield* Predicate.isUndefined(stamp) || Predicate.isUndefined(group)
						? Effect.succeed(Option.none<string>())
						: Effect.option(Effect.tryPromise({catch: fileError, try: () => source.digest('MD5')}))
					if (!(yield* fileDisk(current))) return yield* fileError('The file group changed.')
					if (Option.isSome(digest)) {
						MutableHashMap.set(active, source.uri, {
							current,
							source,
							stored: new host.File(collection, `${prefix}${digest.value}`, source.name)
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
