import {Array, Effect, Function, HashSet, MutableHashMap, MutableRef, Option, Order, Schema, String, pipe} from 'effect'

import {fetch} from 'expo/fetch'

import {SnapshotError} from '#client/snapshot.ts'
import type {SnapshotStorage} from '#client/snapshot.ts'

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
}
export type FileHost<F, D> = {
	readonly Directory: new (root: D, ...parts: string[]) => D
	readonly File: new (...parts: (D | string)[]) => F
	readonly folder: string
	readonly root: D
}
export type Limits = {readonly bytes: number; readonly fileBytes: number; readonly files: number}
type Revision = {readonly accepts: (slot: number, src: string) => boolean; readonly stamp: string}
export type FileRequest = {
	readonly group: string
	readonly name: (type: string) => string
	readonly slot: number
	readonly src: string
}
type OpenFile<F> = {readonly current: () => boolean; readonly source: F; readonly stored: F}

export class CompletedFileError extends Schema.TaggedError<CompletedFileError>()('CompletedFileError', {
	cause: Schema.Defect(),
	network: Schema.Boolean
}) {}

function erase(path: {delete: () => void; exists: boolean}) {
	if (path.exists) path.delete()
}

function list<F, D>(dir: DirectoryTree<F, D>) {
	if (!dir.exists) return []
	return dir.list()
}

function fileError(cause: unknown) {
	return CompletedFileError.make({cause: Option.some(cause), network: false})
}

function fileDisk<A>(use: () => A) {
	return Effect.try({catch: fileError, try: use})
}

function appendBytes(
	reader: ReadableStreamDefaultReader<Uint8Array>,
	writer: Writer,
	limit: number,
	size = 0
): Effect.Effect<number, CompletedFileError> {
	return Effect.gen(function* () {
		const part = yield* Effect.tryPromise({catch: fileError, try: () => reader.read()})
		if (part.done) return size
		const total = size + part.value.byteLength
		if (total > limit) return yield* fileError('The file is too large.')
		yield* Effect.tryPromise({catch: fileError, try: () => writer.writeBytes(part.value)})
		return yield* appendBytes(reader, writer, limit, total)
	})
}

const download = Effect.fnUntraced(function* <F extends StoredFile<F, D>, D>(
	request: FileRequest,
	directory: D,
	File: FileHost<F, D>['File'],
	limit: number
) {
	const response = yield* Effect.tryPromise({
		catch: cause => CompletedFileError.make({cause: Option.some(cause), network: true}),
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
	if (
		response.status !== 200 ||
		body === null ||
		(length !== null && !Option.exists(expected, size => size > 0 && size <= limit))
	) {
		if (body !== null) {
			yield* Effect.ignore(Effect.tryPromise({catch: fileError, try: () => body.cancel()}), {log: 'Warn'})
		}
		return yield* fileError('The server did not send a whole file.')
	}
	const file = yield* fileDisk(
		() => new File(directory, request.name(String.split(response.headers.get('content-type') ?? '', ';')[0]))
	)
	const size = yield* Effect.acquireUseRelease(
		fileDisk(() => {
			file.create()
			return file.open()
		}),
		writer =>
			Effect.acquireUseRelease(
				fileDisk(() => body.getReader()),
				reader => appendBytes(reader, writer, limit),
				reader => Effect.ignore(Effect.tryPromise({catch: fileError, try: () => reader.cancel()}), {log: 'Warn'})
			),
		writer =>
			Effect.ignore(
				fileDisk(() => writer.close()),
				{log: 'Warn'}
			)
	)
	if (size === 0 || Option.exists(expected, bytes => size !== bytes)) return yield* fileError('The file is incomplete.')
	return file
})

function access<A>(use: () => A) {
	return Effect.try({catch: cause => SnapshotError.make({cause}), try: use})
}

// The companion files have no separate credentials: removing either snapshot entry retires the files as well.
export function completedFiles<F extends StoredFile<F, D>, D extends DirectoryTree<F, D>>(
	host: FileHost<F, D>,
	limits: Limits
) {
	const files = new host.Directory(host.root, host.folder)
	const stages = new host.Directory(host.root, 'stages')
	function write(file: F, text: string) {
		if (!file.exists) file.create({intermediates: true})
		file.writeSync(text)
	}
	function epoch() {
		const file = new host.File(host.root, 'epoch')
		if (file.exists) return file.textSync()
		return undefined
	}
	const active = MutableHashMap.empty<string, OpenFile<F>>()
	const groups = MutableHashMap.empty<string, Revision>()

	const storage: SnapshotStorage = {
		read: Effect.fnUntraced(function* (entry) {
			return yield* access(() => {
				const file = new host.File(host.root, entry)
				if (file.exists && file.size <= 6_000_000) return Option.some(file.textSync())
				return Option.none<string>()
			}).pipe(Effect.option, Effect.map(Option.flatten))
		}),
		remove: entry =>
			access(() => {
				erase(new host.File(host.root, entry))
				// Clearing the sign-out marker after a good account read keeps the saved pages; only a new copy or epoch drops them.
				if (entry === 'signOut') return
				MutableHashMap.clear(groups)
				MutableHashMap.clear(active)
				erase(files)
				erase(stages)
			}),
		write: (entry, text) => access(() => write(new host.File(host.root, entry), text))
	}

	function savedFiles(dir: D) {
		return pipe(
			list(dir),
			Array.filter((entry): entry is D => entry instanceof host.Directory),
			Array.flatMap(entry => Array.filter(list(entry), (file): file is F => file instanceof host.File))
		)
	}

	const existing = Effect.fnUntraced(function* (dir: D, prefix: string) {
		const file = yield* fileDisk(() =>
			Option.getOrUndefined(
				Array.findFirst(savedFiles(dir), candidate => String.startsWith(candidate.parentDirectory.name, prefix))
			)
		)
		if (file === undefined) return Option.none<F>()
		const digest = yield* Effect.option(Effect.tryPromise({catch: fileError, try: () => file.digest('MD5')}))
		if (
			file.size > 0 &&
			file.size <= limits.fileBytes &&
			Option.exists(digest, hash => file.parentDirectory.name === `${prefix}${hash}`)
		) {
			return Option.some(file)
		}
		yield* fileDisk(() => erase(file.parentDirectory))
		return Option.none<F>()
	})

	const decoded = Effect.fnUntraced(function* (uri: string, options: {readonly success: boolean}) {
		yield* fileDisk(() => {
			const file = Option.getOrUndefined(MutableHashMap.get(active, uri))
			if (file === undefined || !file.current()) return
			if (!options.success) {
				erase(file.stored.parentDirectory)
				return
			}
			if (file.source.uri === file.stored.uri || file.stored.exists) return
			// Publish only after transfer EOF and acceptance by the caller.
			file.stored.parentDirectory.create({idempotent: true, intermediates: true})
			file.source.copySync(file.stored)

			const pinned = pipe(
				MutableHashMap.values(active),
				Array.fromIterable,
				Array.map(entry => entry.stored.uri),
				HashSet.fromIterable
			)
			pipe(
				list(files),
				Array.filter((entry): entry is D => entry instanceof host.Directory),
				Array.flatMap(savedFiles),
				Array.sortWith(candidate => candidate.lastModified ?? 0, Order.flip(Order.Number)),
				Array.reduce(0, (size, candidate, index) => {
					const total = size + candidate.size
					if ((total > limits.bytes || index >= limits.files) && !HashSet.has(pinned, candidate.uri)) {
						erase(candidate.parentDirectory)
					}
					return total
				})
			)
		})
	})

	const revise = Effect.fnUntraced(function* (key: string, revised: Option.Option<Revision>) {
		const dir = new host.Directory(files, encodeURIComponent(key))
		if (Option.isNone(revised)) {
			MutableHashMap.remove(groups, key)
			yield* fileDisk(() => erase(dir))
			return
		}
		const revision = revised.value
		yield* fileDisk(() => {
			const marker = new host.File(dir, 'manifest')
			if (!marker.exists || marker.textSync() !== revision.stamp) {
				MutableHashMap.set(groups, key, revision)
				erase(dir)
				if (epoch() !== undefined) write(marker, revision.stamp)
			} else if (!MutableHashMap.has(groups, key)) {
				MutableHashMap.set(groups, key, revision)
			}
		})
	})

	return {
		decoded,
		prepare: Effect.ignore(
			access(() => {
				erase(stages)
				if (epoch() === undefined || !new host.File(host.root, 'copy').exists) erase(files)
			}),
			{log: 'Warn'}
		),
		read: (uri: string) => new host.File(uri).base64(),
		revise,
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
					if (group !== undefined && !group.accepts(request.slot, request.src)) {
						return yield* fileError('The file group changed.')
					}
					const collection = new host.Directory(files, encodeURIComponent(request.group))
					const prefix = `p-${request.slot}-`
					if (stamp !== undefined && group !== undefined) {
						const cached = yield* Effect.map(existing(collection, prefix), Option.getOrUndefined)
						if (!(yield* fileDisk(current))) return yield* fileError('The file group changed.')
						if (cached !== undefined) {
							MutableRef.set(opened, Option.some(cached.uri))
							MutableHashMap.set(active, cached.uri, {current, source: cached, stored: cached})
							return cached.uri
						}
					}
					yield* fileDisk(() => dir.create({intermediates: true}))
					const source = yield* download(request, dir, host.File, limits.fileBytes)
					const digest = yield* Effect.option(Effect.tryPromise({catch: fileError, try: () => source.digest('MD5')}))
					if (!(yield* fileDisk(current))) return yield* fileError('The file group changed.')
					if (stamp !== undefined && group !== undefined) {
						Option.match(digest, {
							onNone: Function.constVoid,
							onSome: hash => {
								MutableHashMap.set(active, source.uri, {
									current,
									source,
									stored: new host.File(collection, `${prefix}${hash}`, source.name)
								})
							}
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
		},
		storage
	}
}

export type CompletedFiles = ReturnType<typeof completedFiles>
