import {execPath} from 'node:process'

import {
	Array,
	Boolean,
	ByteSize,
	Config,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	Predicate,
	Exit,
	FileSystem,
	Function,
	Layer,
	Number,
	Option,
	Order,
	Path,
	Random,
	Redacted,
	Ref,
	Schema,
	String,
	pipe
} from 'effect'

import {Dns} from 'effect/net'
import {ChildProcessSpawner} from 'effect/process'

import {ToolPath} from '@deslop/runtime/server/process'
import {dataDirectory} from '@deslop/runtime/server/store'

import {mediaCommand} from './command.ts'
import {MediaError, MediaMetadata, Probe} from './contract.ts'
import type {MediaBudget} from './contract.ts'
import {LOCAL_ONLY, isBlocked, withoutProxy, ytDlpRun} from './media-text.ts'

import {ModelImageBytes, publicAddress, sticky} from '#notes/content.ts'
import {NotesError} from '#notes/contract.ts'
import {isYouTube} from '#notes/shared.ts'

const NOTE_DEADLINE = Duration.hours(1)

// Keep tool diagnostics on the existing media operation, not on the timing stages.
function timeStills(name: string) {
	return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
		pipe(
			effect,
			Effect.exit,
			Effect.tap(exit => {
				if (Exit.isFailure(exit)) return Effect.annotateCurrentSpan('outcome', 'failed')
				return Effect.annotateCurrentSpan('outcome', 'complete')
			}),
			Effect.withSpan(name),
			Effect.flatten
		)
}

// Every media call of a note stops at the note's deadline, however its tools and requests divide the time.
export function withinDeadline(budget: MediaBudget) {
	return <A, R>(effect: Effect.Effect<A, MediaError, R>) =>
		Effect.flatMap(DateTime.now, now =>
			Effect.timeoutOrElse(effect, {
				duration: pipe(now, DateTime.distance(budget.deadline), Duration.max(Duration.zero)),
				orElse: () =>
					Effect.fail(MediaError.make({message: "The note's media work ran past its hour.", reason: 'Budget'}))
			})
		)
}

// When set, every read of a source exits through this proxy, so sites never see the server's address; `{session}` keeps one exit address per request.
export const sourceProxy = Config.option(Config.Redacted('STASH_PROXY'))

export class Media extends Context.Service<Media>()('@deslop/stash/media/server/Media', {
	make: Effect.fnUntraced(function* (directory: string) {
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
		const locate = yield* ToolPath
		const dns = yield* Dns.Dns
		// The media tools work in the app's own folder, emptied at start, so a run a crash cut short leaves nothing behind.
		const scratch = path.join(directory, 'media')
		yield* fs.remove(scratch, {force: true, recursive: true})
		yield* fs.makeDirectory(scratch, {mode: 0o700, recursive: true})
		const budgets = yield* Ref.make(0)

		const run = mediaCommand(fs, path, locate)
		// Each call works in its own folder inside the note's.
		const workspace = Effect.fnUntraced(function* (budget: MediaBudget, prefix: string) {
			yield* fs.makeDirectory(budget.directory, {mode: 0o700, recursive: true})
			return yield* fs.makeTempDirectoryScoped({directory: budget.directory, prefix})
		})
		const ytDlpArgs = [
			'--js-runtimes',
			`node:${execPath}`,
			'--ffmpeg-location',
			yield* locate('ffmpeg'),
			'--no-progress',
			'--no-warnings',
			'--no-playlist'
		]
		const exit = yield* sourceProxy

		// yt-dlp fetches only a link the page reader would read itself; where it connects after that is up to it and the proxy.
		const publicLink = Effect.fnUntraced(function* (link: string) {
			yield* pipe(
				Effect.try({
					catch: cause => NotesError.make({cause, message: 'The media link is invalid.'}),
					try: () => new URL(link)
				}),
				Effect.flatMap(publicAddress),
				Effect.provideService(Dns.Dns, dns),
				Effect.mapError(cause => MediaError.make({cause, message: 'yt-dlp reads only public web links.'}))
			)
		})

		// A residential exit can be offline or flagged by the site, so a blocked run retries twice, each time from another exit address.
		const fetch = Effect.fnUntraced(function* (
			budget: MediaBudget,
			link: string,
			args: string[],
			limit: ByteSize.ByteSize = ByteSize.mebibytes(4)
		) {
			yield* publicLink(link)
			return yield* Effect.repeat(
				Effect.gen(function* () {
					const session = `${yield* Random.nextIntBetween(10_000_000, 99_999_999)}`
					const proxy = pipe(exit, Option.map(sticky(session)), Option.map(Redacted.value))
					const command = ytDlpRun([...ytDlpArgs, ...args, link], proxy)
					const result = yield* run(budget, 'yt-dlp', command.args, {output: limit, stdin: command.stdin})
					return {
						...result,
						stderr: Option.match(proxy, {onNone: () => result.stderr, onSome: url => withoutProxy(result.stderr, url)})
					}
				}),
				{
					times: Boolean.match(Option.isSome(exit), {onFalse: Function.constant(0), onTrue: Function.constant(2)}),
					while: result => result.exitCode !== 0 && isBlocked(result.stderr)
				}
			)
		})

		function withProcesses<A, E>(
			effect: Effect.Effect<A, E, ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path>
		) {
			return pipe(
				effect,
				Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
				Effect.provideService(FileSystem.FileSystem, fs),
				Effect.provideService(Path.Path, path),
				Effect.mapError(cause =>
					pipe(
						cause,
						Option.liftPredicate(Schema.is(MediaError)),
						Option.getOrElse(() => MediaError.make({cause, message: 'Cannot extract the media'}))
					)
				)
			)
		}

		const probe = Effect.fnUntraced(function* (budget: MediaBudget, file: string) {
			const result = yield* run(
				budget,
				'ffprobe',
				['-v', 'error', ...LOCAL_ONLY, '-show_entries', 'format=duration:stream=index,codec_type', '-of', 'json', file],
				{output: ByteSize.mebibytes(4), stdin: Option.none()}
			)
			if (result.exitCode !== 0) {
				return yield* MediaError.make({message: `ffprobe cannot inspect the media: ${result.stderr}`})
			}
			return yield* Schema.decodeEffect(Schema.fromJsonString(Probe))(new TextDecoder().decode(result.stdout))
		})

		const lengthOf = Effect.fnUntraced(function* (budget: MediaBudget, file: string) {
			return Option.flatMap((yield* probe(budget, file)).format, format => format.duration)
		})

		const sample = Effect.fnUntraced(function* (budget: MediaBudget, video: string, work: string) {
			const length = yield* Effect.fromOption(yield* lengthOf(budget, video), () =>
				MediaError.make({message: 'The video duration is unknown; frames could not be sampled.'})
			)
			const seconds = Duration.toSeconds(length)
			// A still every 15 seconds, 12 to 48 of them, so a short clip shows its captions and a long talk its slides.
			const count = Number.clamp(Math.ceil(seconds / 15), {maximum: 48, minimum: 12})
			const sampled = yield* run(
				budget,
				'ffmpeg',
				[
					'-v',
					'error',
					...LOCAL_ONLY,
					'-i',
					video,
					'-vf',
					`fps=${count}/${seconds},scale='min(1024,iw)':-2`,
					'-frames:v',
					`${count}`,
					'-q:v',
					'5',
					path.join(work, 'frame-%02d.jpg')
				],
				{output: ByteSize.mebibytes(4), stdin: Option.none()}
			)
			if (sampled.exitCode !== 0) {
				return yield* MediaError.make({message: `ffmpeg cannot sample the video: ${sampled.stderr}`})
			}
			return yield* pipe(
				yield* fs.readDirectory(work),
				Array.filter(String.startsWith('frame-')),
				Array.sort(Order.String),
				Effect.forEach(
					Effect.fnUntraced(function* (file, index) {
						return {bytes: yield* fs.readFile(path.join(work, file)), seconds: Duration.times(length, index / count)}
					}),
					{concurrency: 'unbounded'}
				)
			)
		}, timeStills('Media.decodeStills'))

		return {
			budget: Effect.withSpan(
				Effect.gen(function* () {
					const folder = path.join(scratch, `note-${yield* Ref.getAndUpdate(budgets, Number.increment)}`)
					yield* Effect.addFinalizer(() =>
						Effect.ignore(fs.remove(folder, {force: true, recursive: true}), {
							log: 'Warn',
							message: "A note's media folder stays until the next start"
						})
					)
					return {deadline: DateTime.addDuration(yield* DateTime.now, NOTE_DEADLINE), directory: folder}
				}),
				'Media.budget'
			),
			fetch,
			fileFrames: Effect.fn('Media.fileFrames')(
				function* (budget: MediaBudget, file: string) {
					return yield* sample(budget, file, yield* workspace(budget, 'deslop-media-'))
				},
				Effect.scoped,
				withProcesses,
				(effect, budget) => withinDeadline(budget)(effect)
			),
			frames: Effect.fn('Media.frames')(
				function* (budget: MediaBudget, link: string) {
					const work = yield* workspace(budget, 'deslop-media-')
					// A slow stills download shouldn't hold tagging or leave a budget issue on the note.
					yield* pipe(
						fetch(budget, link, [
							'-f',
							// YouTube offers no plain mp4 to a server, so the stills come from a video-only stream; 480p keeps slide text readable.
							'bv*[height<=480]/wv*/b',
							'--max-filesize',
							'500M',
							'-o',
							path.join(work, 'video.%(ext)s')
						]),
						Effect.timeoutOrElse({
							duration: '2 minutes',
							orElse: () =>
								Effect.fail(MediaError.make({message: 'yt-dlp took too long to download the video for stills.'}))
						}),
						Effect.flatMap(download => {
							if (download.exitCode === 0) return Effect.void
							return MediaError.make({message: `yt-dlp cannot download the video: ${download.stderr}`})
						}),
						timeStills('Media.downloadStills')
					)

					return yield* sample(
						budget,
						path.join(
							work,
							yield* pipe(
								Array.findFirst(yield* fs.readDirectory(work), String.startsWith('video.')),
								Effect.fromOption,
								Effect.mapError(cause => MediaError.make({cause, message: 'yt-dlp downloaded no video'}))
							)
						),
						work
					)
				},
				Effect.scoped,
				withProcesses,
				(effect, budget) => withinDeadline(budget)(effect)
			),
			inspect: Effect.fn('Media.inspect')(
				function* (budget: MediaBudget, link: string, video: Option.Option<string>) {
					const inspect = Effect.fnUntraced(function* (url: string) {
						const dump = yield* fetch(
							budget,
							url,
							[
								'--dump-single-json',
								'--flat-playlist',
								'--skip-download',
								// Some extractors only expose subtitle metadata when subtitle extraction is requested.
								'--write-subs',
								'--write-auto-subs',
								'--simulate',
								// The top comments hold corrections, answers and pushback; only YouTube can cap how many load.
								...Boolean.match(isYouTube(link), {
									onFalse: () => [],
									onTrue: () => [
										'--write-comments',
										'--extractor-args',
										'youtube:comment_sort=top;max_comments=60,60,0,0'
									]
								})
							],
							// Sixty comments and every format and caption track of a long video fit.
							ByteSize.mebibytes(32)
						)
						if (dump.exitCode !== 0) {
							return yield* MediaError.make({
								message: `yt-dlp cannot read the video: ${String.replaceAll(dump.stderr, /https?:\/\/\S+/gu, '<link>')}`
							})
						}
						const media = yield* Schema.decodeEffect(Schema.fromJsonString(MediaMetadata))(
							new TextDecoder().decode(dump.stdout)
						)
						if (Option.contains(media._type, 'playlist')) {
							return yield* MediaError.make({message: 'The link holds several videos.'})
						}
						return {media, url}
					})
					return yield* Effect.catch(inspect(link), error =>
						pipe(
							video,
							Option.filter(Predicate.not(Equal.equals(link))),
							Option.match({
								onNone: () => Effect.fail(error),
								onSome: url =>
									Effect.andThen(
										Effect.logWarning('The primary media link could not be inspected', error),
										inspect(url)
									)
							})
						)
					)
				},
				Effect.scoped,
				withProcesses,
				(effect, budget) => withinDeadline(budget)(effect)
			),
			// What the transcripts reuse: the tools the media work runs with.
			lengthOf,
			photo: Effect.fn('Media.photo')(
				function* (budget: MediaBudget, file: string) {
					const result = yield* run(
						budget,
						'ffmpeg',
						[
							'-v',
							'error',
							...LOCAL_ONLY,
							'-i',
							file,
							'-vf',
							'scale=1600:1600:force_original_aspect_ratio=decrease',
							'-frames:v',
							'1',
							'-q:v',
							'5',
							'-f',
							'mjpeg',
							'pipe:1'
						],
						{output: ByteSize.bytes(ModelImageBytes), stdin: Option.none()}
					)
					if (result.exitCode !== 0 || result.stdout.byteLength === 0) {
						return yield* MediaError.make({message: 'The saved photo could not be resized.'})
					}
					return result.stdout
				},
				withProcesses,
				(effect, budget) => withinDeadline(budget)(effect),
				timeStills('Media.resizePhoto')
			),
			probe,
			run,
			withProcesses,
			workspace
		}
	})
}) {
	static readonly layer = (directory: string) => Layer.effect(this, this.make(directory))
}

export const layerMedia = Layer.unwrap(Effect.map(dataDirectory, Media.layer))
