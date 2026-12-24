import {execPath} from 'node:process'

import {
	Array,
	ByteSize,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	Predicate,
	FileSystem,
	Layer,
	Number,
	Option,
	Order,
	Path,
	Random,
	Redacted,
	Ref,
	Schema,
	Semaphore,
	String,
	Struct,
	pipe
} from 'effect'

import {Dns} from 'effect/net'
import {ChildProcessSpawner} from 'effect/process'

import {ToolPath} from '@deslop/runtime/server/process'
import {dataDirectory} from '@deslop/runtime/server/store'

import {mediaCommand} from './command.ts'
import {MediaBudget, MediaError, MediaMetadata, Probe, Still} from './contract.ts'
import {sourceProxy, timeStills, withinDeadline} from './deadline.ts'
import {LOCAL_ONLY, isBlocked, withoutProxy, ytDlpRun} from './media-text.ts'

import {publicUrl, sticky} from '#notes/content.ts'
import {NotesError} from '#notes/contract.ts'
import type {Image} from '#notes/contract.ts'
import {isYouTube} from '#notes/shared.ts'
import {plateOf} from '#sources/icons.ts'
import type {IconFormat, Plate} from '#sources/icons.ts'

// An icon's side in pixels, sharp at the 11 points a row draws it on any screen, and the largest one opened.
const ICON_SIDE = 48
const PLATES = {dark: '0x1c1c1e', light: '0xf2f2f2'} as const satisfies Record<Plate, string>
const NOTE_DEADLINE = Duration.hours(1)

// An icon fitted whole into this many pixels, centred on a clear square.
function iconDrawing(side: number) {
	return `[0:v]format=rgba,scale=${side}:${side}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${ICON_SIDE}:${ICON_SIDE}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`
}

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
			return yield* Effect.try({
				catch: cause =>
					NotesError.make({cause: Option.some(cause), message: 'The media link is invalid.', reason: Option.none()}),
				try: () => new URL(link)
			}).pipe(
				Effect.flatMap(publicUrl),
				Effect.provideService(Dns.Dns, dns),
				Effect.mapError(cause =>
					MediaError.make({
						cause: Option.some(cause),
						message: 'yt-dlp reads only public web links.',
						reason: Option.none()
					})
				)
			)
		})

		// A residential exit can be offline or flagged by the site, so a blocked run retries twice, each time from another exit address.
		const fetch = Effect.fnUntraced(function* (
			budget: MediaBudget,
			link: string,
			args: string[],
			limit: ByteSize.ByteSize = ByteSize.mebibytes(4)
		) {
			const target = yield* publicLink(link)
			return yield* Effect.repeat(
				Effect.gen(function* () {
					const session = `${yield* Random.nextIntBetween(10_000_000, 99_999_999)}`
					const proxy = pipe(exit, Option.map(sticky(session)), Option.map(Redacted.value))
					const command = ytDlpRun([...ytDlpArgs, ...args, target.url.href], proxy)
					const result = yield* run(budget, 'yt-dlp', command.args, {output: limit, stdin: command.stdin})
					return {
						...result,
						stderr: Option.match(proxy, {onNone: () => result.stderr, onSome: url => withoutProxy(result.stderr, url)})
					}
				}),
				{times: Option.isSome(exit) ? 2 : 0, while: result => result.exitCode !== 0 && isBlocked(result.stderr)}
			)
		})

		function withProcesses<A, E>(
			effect: Effect.Effect<A, E, ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path>
		) {
			return effect.pipe(
				Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
				Effect.provideService(FileSystem.FileSystem, fs),
				Effect.provideService(Path.Path, path),
				Effect.mapError(cause =>
					pipe(
						cause,
						Option.liftPredicate(Schema.is(MediaError)),
						Option.getOrElse(() =>
							MediaError.make({cause: Option.some(cause), message: 'Cannot extract the media', reason: Option.none()})
						)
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
				return yield* MediaError.make({
					message: `ffprobe cannot inspect the media: ${result.stderr}`,
					reason: Option.none()
				})
			}
			return yield* Schema.decodeEffect(Schema.fromJsonString(Probe))(new TextDecoder().decode(result.stdout))
		})

		const lengthOf = Effect.fnUntraced(function* (budget: MediaBudget, file: string) {
			return Option.flatMap((yield* probe(budget, file)).format, Struct.get('duration'))
		})

		const sample = Effect.fnUntraced(function* (budget: MediaBudget, video: string, work: string) {
			const length = yield* Effect.fromOption(yield* lengthOf(budget, video), () =>
				MediaError.make({message: 'The video duration is unknown; frames could not be sampled.', reason: Option.none()})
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
				return yield* MediaError.make({
					message: `ffmpeg cannot sample the video: ${sampled.stderr}`,
					reason: Option.none()
				})
			}
			return yield* pipe(
				yield* fs.readDirectory(work),
				Array.filter(String.startsWith('frame-')),
				Array.sort(Order.String),
				// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- The ordered frame set and its time offsets belong to one extraction. A missing frame invalidates that extraction.
				Effect.forEach(
					Effect.fnUntraced(function* (file, index) {
						return Still.make({
							bytes: yield* fs.readFile(path.join(work, file)),
							seconds: Duration.times(length, index / count)
						})
					}),
					{concurrency: 'unbounded'}
				)
			)
		}, timeStills('Media.decodeStills'))

		const allowance = Effect.withSpan(
			Effect.gen(function* () {
				const folder = path.join(scratch, `note-${yield* Ref.getAndUpdate(budgets, Number.increment)}`)
				yield* Effect.addFinalizer(() =>
					Effect.ignore(fs.remove(folder, {force: true, recursive: true}), {
						log: 'Warn',
						message: "A note's media folder stays until the next start"
					})
				)
				return MediaBudget.make({deadline: DateTime.addDuration(yield* DateTime.now, NOTE_DEADLINE), directory: folder})
			}),
			'Media.budget'
		)

		// A wall asks for many at once, and each runs ffmpeg.
		const drawing = yield* Semaphore.make(4)
		const shrink = Effect.fnUntraced(
			function* (picture: Image, drawn: {readonly graph: string; readonly output: readonly string[]}) {
				const own = yield* allowance
				const input = path.join(yield* workspace(own, 'deslop-picture-'), 'picture')
				yield* fs.writeFile(input, picture.bytes)
				const result = yield* run(
					own,
					'ffmpeg',
					[
						'-v',
						'error',
						...LOCAL_ONLY,
						'-i',
						input,
						'-vf',
						drawn.graph,
						'-frames:v',
						'1',
						'-f',
						'image2pipe',
						...drawn.output,
						'pipe:1'
					],
					{output: ByteSize.mebibytes(4), stdin: Option.none()}
				)
				if (result.exitCode !== 0) {
					return yield* MediaError.make({
						message: `ffmpeg cannot shrink the picture: ${result.stderr}`,
						reason: Option.none()
					})
				}
				return result.stdout
			},
			Effect.scoped,
			Effect.timeoutOrElse({
				duration: '30 seconds',
				orElse: () =>
					Effect.fail(MediaError.make({message: 'Shrinking the picture took too long.', reason: Option.none()}))
			}),
			withProcesses,
			Semaphore.withPermit(drawing)
		)

		return {
			budget: allowance,
			fetch,
			frames: Effect.fn('Media.frames')(
				function* (budget: MediaBudget, link: string) {
					const work = yield* workspace(budget, 'deslop-media-')
					// A slow stills download shouldn't hold tagging or leave a budget issue on the note.
					yield* fetch(budget, link, [
						'-f',
						// YouTube offers no plain mp4 to a server, so the stills come from a video-only stream; 480p keeps slide text readable.
						'bv*[height<=480]/wv*/b',
						'--max-filesize',
						'500M',
						'-o',
						path.join(work, 'video.%(ext)s')
					]).pipe(
						Effect.timeoutOrElse({
							duration: '2 minutes',
							orElse: () =>
								Effect.fail(
									MediaError.make({
										message: 'yt-dlp took too long to download the video for stills.',
										reason: Option.none()
									})
								)
						}),
						Effect.flatMap(download => {
							if (download.exitCode === 0) return Effect.void
							return MediaError.make({
								message: `yt-dlp cannot download the video: ${download.stderr}`,
								reason: Option.none()
							})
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
								Effect.mapError(cause =>
									MediaError.make({
										cause: Option.some(cause),
										message: 'yt-dlp downloaded no video',
										reason: Option.none()
									})
								)
							)
						),
						work
					)
				},
				Effect.scoped,
				withProcesses,
				(effect, budget) => withinDeadline(budget)(effect)
			),
			// A site's icon as one small PNG, drawn again from its pixels so nothing else its file holds is kept, on a square of its own where a page would swallow it.
			icon: Effect.fn('Media.icon')(
				function* (found: {readonly bytes: Uint8Array; readonly format: IconFormat}) {
					const own = yield* allowance
					const work = yield* workspace(own, 'deslop-icon-')
					const input = path.join(work, 'icon')
					yield* fs.writeFile(input, found.bytes)
					const draw = Effect.fnUntraced(function* (graph: string, output: readonly string[]) {
						const result = yield* run(
							own,
							'ffmpeg',
							[
								'-v',
								'error',
								...LOCAL_ONLY,
								'-max_pixels',
								`${2048 * 2048}`,
								'-f',
								found.format,
								'-i',
								input,
								'-filter_complex',
								graph,
								'-frames:v',
								'1',
								...output,
								'pipe:1'
							],
							{output: ByteSize.kibibytes(256), stdin: Option.none()}
						)
						if (result.exitCode !== 0) {
							return yield* MediaError.make({
								message: `ffmpeg cannot draw the icon: ${result.stderr}`,
								reason: Option.none()
							})
						}
						return result.stdout
					})
					const plate = plateOf(yield* draw(iconDrawing(ICON_SIDE), ['-f', 'rawvideo', '-pix_fmt', 'rgba']))
					return yield* draw(
						Option.match(plate, {
							onNone: () => iconDrawing(ICON_SIDE),
							onSome: shade =>
								`${iconDrawing(ICON_SIDE - 14)}[icon];color=${PLATES[shade]}:s=${ICON_SIDE}x${ICON_SIDE}[plate];[plate][icon]overlay`
						}),
						['-f', 'image2pipe', '-c:v', 'png']
					)
				},
				Effect.scoped,
				Effect.timeoutOrElse({
					duration: '30 seconds',
					orElse: () =>
						Effect.fail(MediaError.make({message: 'Drawing the icon took too long.', reason: Option.none()}))
				}),
				withProcesses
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
								...(isYouTube(link)
									? ['--write-comments', '--extractor-args', 'youtube:comment_sort=top;max_comments=60,60,0,0']
									: [])
							],
							// Sixty comments and every format and caption track of a long video fit.
							ByteSize.mebibytes(32)
						)
						if (dump.exitCode !== 0) {
							return yield* MediaError.make({
								message: `yt-dlp cannot read the video: ${String.replaceAll(dump.stderr, /https?:\/\/\S+/gu, '<link>')}`,
								reason: Option.none()
							})
						}
						const media = yield* Schema.decodeEffect(Schema.fromJsonString(MediaMetadata))(
							new TextDecoder().decode(dump.stdout)
						)
						if (Option.contains(media._type, 'playlist')) {
							return yield* MediaError.make({message: 'The link holds several videos.', reason: Option.none()})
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
			probe,
			run,
			// A picture small enough to send inside a page that loads nothing itself: 72 × 72 for a 36 × 36 mark on a dense screen, cropped near its top, where a post's face or headline sits.
			thumbnail: Effect.fn('Media.thumbnail')((picture: Image) =>
				shrink(picture, {
					graph: 'scale=72:72:force_original_aspect_ratio=increase,crop=72:72:(iw-72)/2:(ih-72)/5',
					output: ['-q:v', '5', '-c:v', 'mjpeg']
				})
			),
			// A picture as a wall's tile draws it on a dense screen, whole, its shorter side at most 480.
			tile: Effect.fn('Media.tile')((picture: Image) =>
				shrink(picture, {
					graph: "scale='if(gt(iw,ih),-2,min(480,iw))':'if(gt(iw,ih),min(480,ih),-2)'",
					output: ['-quality', '75', '-c:v', 'libwebp']
				})
			),
			withProcesses,
			workspace
		}
	})
}) {
	static readonly layer = (directory: string) => Layer.effect(this, this.make(directory))
}

export const layerMedia = Layer.unwrap(Effect.map(dataDirectory, Media.layer))
