import {execPath} from 'node:process'

import {
	Array,
	ByteSize,
	Context,
	Duration,
	Effect,
	Equal,
	Predicate,
	FileSystem,
	Function,
	Layer,
	Number,
	Option,
	Order,
	Path,
	Ref,
	Schema,
	Semaphore,
	String,
	Struct,
	pipe
} from 'effect'

import {Dns} from 'effect/net'
import {ChildProcessSpawner} from 'effect/process'

import {Origins} from '@deslop/runtime/server/origins'
import {ToolPath} from '@deslop/runtime/server/process'
import {dataDirectory} from '@deslop/runtime/server/store'

import {mediaCommand} from './command.ts'
import {MediaError, MediaMetadata, Probe, Still} from './contract.ts'
import {Gate} from './gate.ts'
import {isBlocked} from './media-text.ts'
import {sourceProxy} from './proxy.ts'

import {exitOf, publicUrl, webUrl} from '#notes/content.ts'
import type {Image} from '#notes/contract.ts'
import {sourceOf} from '#notes/shared.ts'
import {plateOf} from '#sources/icons.ts'
import type {IconFormat, Plate} from '#sources/icons.ts'

// An icon's side in pixels, sharp at the 11 points a row draws it on any screen, and the largest one opened.
const ICON_SIDE = 48
// How a picture is drawn small.
const SMALL = ['-quality', '75', '-c:v', 'libwebp']
const PLATES = {dark: '0x1c1c1e', light: '0xf2f2f2'} as const satisfies Record<Plate, string>

// An icon fitted whole into this many pixels, centred on a clear square.
function iconDrawing(side: number) {
	return `[0:v]format=rgba,scale=${side}:${side}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${ICON_SIDE}:${ICON_SIDE}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`
}

// A video's page as one run of yt-dlp opened it: what it said, kept in a file, and the exit address the files it names are given to.
export type Opened = {readonly file: string; readonly link: string; readonly proxy: Option.Option<string>}

export type Inspected = {readonly media: MediaMetadata; readonly opened: Opened}

export class Media extends Context.Service<Media>()('@deslop/stash/media/server/Media', {
	make: Effect.fnUntraced(function* (directory: string) {
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		// Only these: a caller's folders go with the caller's own scope, not with the app's.
		const services = Context.pick(
			ChildProcessSpawner.ChildProcessSpawner,
			FileSystem.FileSystem,
			Path.Path
		)(yield* Effect.context<ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path>())
		const locate = yield* ToolPath
		const open = yield* Gate
		const outside = Context.pick(Dns.Dns, Origins)(yield* Effect.context<Dns.Dns | Origins>())
		// The media tools work in the app's own folder, emptied at start, so a run a crash cut short leaves nothing behind.
		const scratch = path.join(directory, 'media')
		yield* fs.remove(scratch, {force: true, recursive: true})
		yield* fs.makeDirectory(scratch, {mode: 0o700, recursive: true})

		const run = mediaCommand(fs, path, locate, scratch)
		// What ffmpeg or ffprobe wrote of a file already here. It opens only files, so a crafted container or playlist cannot make it fetch.
		const local = Effect.fnUntraced(function* (
			tool: string,
			work: string,
			args: readonly string[],
			output: ByteSize.ByteSize = ByteSize.mebibytes(4)
		) {
			const result = yield* run(tool, ['-v', 'error', '-protocol_whitelist', 'file', ...args], {
				output,
				stdin: Option.none()
			})
			if (result.exitCode === 0) return result.stdout
			return yield* MediaError.make({message: `${tool} cannot ${work}: ${result.stderr}`})
		})
		// Each call works in its own folder.
		const workspace = fs.makeTempDirectoryScoped({directory: scratch})
		const ytDlpArgs = ['--js-runtimes', `node:${execPath}`, '--no-progress', '--no-warnings', '--no-playlist']
		const exit = yield* sourceProxy

		// yt-dlp opens only a link the page reader would read itself; the gate holds whatever it connects to after that to the same.
		const publicLink = Effect.fnUntraced(function* (link: string) {
			return yield* webUrl(link).pipe(
				Effect.flatMap(publicUrl),
				Effect.provideContext(outside),
				Effect.mapError(cause =>
					MediaError.make({cause: Option.some(cause), message: 'yt-dlp reads only public web links.'})
				)
			)
		})

		// A residential exit can be offline or flagged by the site, so a blocked run retries twice, each time from another exit address. A page opened already is not opened again, unless its files are refused.
		const fetch = Effect.fnUntraced(function* (
			link: string,
			args: string[],
			options: {readonly limit?: ByteSize.ByteSize; readonly opened?: Option.Option<Opened>} = {}
		) {
			const target = yield* publicLink(link)
			const opened = yield* Ref.make(Option.filter(options.opened ?? Option.none<Opened>(), page => page.link === link))
			return yield* Effect.repeat(
				Effect.scoped(
					Effect.gen(function* () {
						const page = yield* Ref.getAndSet(opened, Option.none())
						const proxy = yield* Option.match(page, {
							onNone: () => Effect.transposeOption(Option.map(exit, exitOf)),
							onSome: found => Effect.succeed(found.proxy)
						})
						const source = Option.match(page, {
							onNone: () => [target.url.href],
							onSome: found => ['--load-info-json', found.file]
						})
						const gate = yield* Effect.provideContext(open(proxy), outside)
						const result = yield* run(
							'yt-dlp',
							// Its way out is read from stdin, as every process here can read another's arguments.
							['--config-locations', '-', ...ytDlpArgs, ...args, ...source],
							{output: options.limit ?? ByteSize.mebibytes(4), stdin: Option.some(`--proxy ${gate}\n`)}
						)
						// Without any link, as a video's file may be signed for its reader, nor the prompt for what stdin holds.
						const stderr = pipe(
							result.stderr,
							String.replace(/^Reading options from STDIN.*\n/u, ''),
							String.replaceAll(/https?:\/\/\S+/gu, '<link>')
						)
						return {...result, proxy, stderr}
					})
				),
				{times: Option.isSome(exit) ? 2 : 0, while: result => result.exitCode !== 0 && isBlocked(result.stderr)}
			)
		})

		function withProcesses<A, E, R>(
			effect: Effect.Effect<A, E, R | ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path>
		) {
			return effect.pipe(
				Effect.provideContext(services),
				Effect.mapError(cause =>
					pipe(
						cause,
						Option.liftPredicate(Schema.is(MediaError)),
						Option.getOrElse(() => MediaError.make({cause: Option.some(cause), message: 'Cannot extract the media'}))
					)
				)
			)
		}

		const probe = Effect.fnUntraced(function* (file: string) {
			const found = yield* local('ffprobe', 'inspect the media', [
				'-show_entries',
				'format=duration:stream=codec_type',
				'-of',
				'json',
				file
			])
			return yield* Schema.decodeEffect(Schema.fromJsonString(Probe))(new TextDecoder().decode(found))
		})

		const lengthOf = Effect.fnUntraced(function* (file: string) {
			return Option.flatMap((yield* probe(file)).format, Struct.get('duration'))
		})

		// Whether a video has a whole frame at least every 10 seconds, from its start to its end. Some decoders skip nothing, as for VP9: listing a long video then takes as long as decoding it, so past 5 seconds the answer is no.
		const hasWholeFrames = Effect.fnUntraced(
			function* (video: string, seconds: number) {
				const frames = yield* local(
					'ffprobe',
					'list the frames',
					// What the decoder itself calls whole: a file may mark more.
					['-skip_frame', 'nokey', '-select_streams', 'v:0', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', video]
				)
				const times = pipe(
					new TextDecoder().decode(frames),
					String.split('\n'),
					Array.map(line => Number.parse(Array.headNonEmpty(String.split(line, ',')))),
					Array.getSomes
				)
				return pipe(
					[0, ...times],
					Array.zip([...times, seconds]),
					Array.every(gap => gap[1] - gap[0] <= 10)
				)
			},
			Effect.timeout('5 seconds'),
			Effect.tapError(error => Effect.logInfo('The whole frames were not listed; decoding every frame', error)),
			Effect.orElseSucceed(Function.constFalse)
		)

		const sample = Effect.fnUntraced(function* (video: string, work: string) {
			const length = yield* Effect.fromOption(yield* lengthOf(video), () =>
				MediaError.make({message: 'The video duration is unknown; frames could not be sampled.'})
			)
			const seconds = Duration.toSeconds(length)
			// A still every 15 seconds, 12 to 48 of them, so a short clip shows its captions and a long talk its slides.
			const count = Number.clamp(Math.ceil(seconds / 15), {maximum: 48, minimum: 12})
			yield* local('ffmpeg', 'sample the video', [
				// Past 12 stills they stand 15 seconds or more apart. Decoding whole frames alone takes a quarter of the time, but shows an older moment where they are rare.
				...(count > 12 && (yield* hasWholeFrames(video, seconds)) ? ['-skip_frame', 'nokey'] : []),
				'-i',
				video,
				'-vf',
				// Rounded up, a still is the last frame before its time; by default it is one half a step later. Counted from zero, as a first frame that comes a moment late would move them all by a step.
				`fps=${count}/${seconds}:round=up:start_time=0,scale='min(1024,iw)':-2`,
				'-frames:v',
				`${count}`,
				'-q:v',
				'5',
				path.join(work, 'frame-%02d.jpg')
			])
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
		}, Effect.withSpan('Media.decodeStills'))

		// A wall asks for many at once, and each runs ffmpeg. What the AI is shown waits in a line of its own, so no tile waits for a read.
		const drawing = yield* Semaphore.make(4)
		const viewing = yield* Semaphore.make(4)
		const shrink = Effect.fnUntraced(
			function* (picture: Image, graph: string) {
				const input = path.join(yield* workspace, 'picture')
				yield* fs.writeFile(input, picture.bytes)
				return yield* local('ffmpeg', 'shrink the picture', [
					// Over any iPhone's photo, and little enough to decode a few at once.
					'-max_pixels',
					`${8192 * 8192}`,
					'-i',
					input,
					'-vf',
					graph,
					'-frames:v',
					'1',
					'-f',
					'image2pipe',
					...SMALL,
					'pipe:1'
				])
			},
			Effect.scoped,
			Effect.timeoutOrElse({
				duration: '30 seconds',
				orElse: () => Effect.fail(MediaError.make({message: 'Shrinking the picture took too long.'}))
			}),
			withProcesses
		)

		return {
			fetch,
			frames: Effect.fn('Media.frames')(
				function* (link: string, opened: Option.Option<Opened>) {
					const work = yield* workspace
					// A slow stills download shouldn't hold tagging for long.
					yield* fetch(
						link,
						[
							'-f',
							// YouTube offers no plain mp4 to a server, so the stills come from a video-only stream.
							'bv*/b',
							'-S',
							// 480 pixels across the shorter side keep slide text readable; of the files that size, the smallest.
							'res:480,+size',
							'--max-filesize',
							'500M',
							'-o',
							path.join(work, 'video.%(ext)s')
						],
						{opened}
					).pipe(
						Effect.timeoutOrElse({
							duration: '2 minutes',
							orElse: () =>
								Effect.fail(MediaError.make({message: 'yt-dlp took too long to download the video for stills.'}))
						}),
						Effect.flatMap(download => {
							if (download.exitCode === 0) return Effect.void
							return MediaError.make({message: `yt-dlp cannot download the video: ${download.stderr}`})
						}),
						Effect.withSpan('Media.downloadStills')
					)

					const video = Array.findFirst(yield* fs.readDirectory(work), String.startsWith('video.'))
					if (Option.isNone(video)) {
						yield* Effect.annotateCurrentSpan('stills', 0)
						return Array.empty<Still>()
					}
					return yield* sample(path.join(work, video.value), work)
				},
				Effect.scoped,
				withProcesses
			),
			// A site's icon as one small PNG, drawn again from its pixels so nothing else its file holds is kept, on a square of its own where a page would swallow it.
			icon: Effect.fn('Media.icon')(
				function* (found: {readonly bytes: Uint8Array; readonly format: IconFormat}) {
					const work = yield* workspace
					const input = path.join(work, 'icon')
					yield* fs.writeFile(input, found.bytes)
					function draw(graph: string, output: readonly string[]) {
						return local(
							'ffmpeg',
							'draw the icon',
							[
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
							ByteSize.kibibytes(256)
						)
					}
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
					orElse: () => Effect.fail(MediaError.make({message: 'Drawing the icon took too long.'}))
				}),
				withProcesses
			),
			// What a video's page says, and the page itself, for its words and its picture to be had from without opening it again.
			inspect: Effect.fn('Media.inspect')(function* (link: string, video: Option.Option<string>) {
				const file = path.join(yield* workspace, 'page.json')
				const inspect = Effect.fnUntraced(function* (url: string) {
					const dump = yield* fetch(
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
							...(sourceOf(link) === 'YouTube'
								? ['--write-comments', '--extractor-args', 'youtube:comment_sort=top;max_comments=60,60,0,0']
								: [])
						],
						// Sixty comments and every format and caption track of a long video fit.
						{limit: ByteSize.mebibytes(32)}
					)
					if (dump.exitCode !== 0) {
						return yield* MediaError.make({message: `yt-dlp cannot read the video: ${dump.stderr}`})
					}
					const media = yield* Schema.decodeEffect(Schema.fromJsonString(MediaMetadata))(
						new TextDecoder().decode(dump.stdout)
					)
					if (Option.contains(media._type, 'playlist')) {
						return yield* MediaError.make({message: 'The link holds several videos.'})
					}
					yield* fs.writeFile(file, dump.stdout, {mode: 0o600})
					return {media, opened: {file, link: url, proxy: dump.proxy}} satisfies Inspected
				})
				return yield* Effect.catch(inspect(link), error =>
					pipe(
						video,
						Option.filter(Predicate.not(Equal.equals(link))),
						Option.match({
							onNone: () => Effect.fail(error),
							onSome: url =>
								Effect.andThen(Effect.logWarning('The primary media link could not be inspected', error), inspect(url))
						})
					)
				)
			}, withProcesses),
			// What the transcripts reuse: the tools the media work runs with.
			lengthOf,
			local,
			probe,
			// A picture small enough to send inside a page that loads nothing itself: 72 × 72 for a 36 × 36 mark on a dense screen, cropped near its top, where a post's face or headline sits.
			thumbnail: Effect.fn('Media.thumbnail')(
				(picture: Image) =>
					shrink(picture, 'scale=72:72:force_original_aspect_ratio=increase,crop=72:72:(iw-72)/2:(ih-72)/5'),
				Semaphore.withPermit(drawing)
			),
			// A picture as a wall's tile draws it on a dense screen, whole, its shorter side at most 640.
			tile: Effect.fn('Media.tile')(
				(picture: Image) => shrink(picture, "scale='if(gt(iw,ih),-2,min(640,iw))':'if(gt(iw,ih),min(640,ih),-2)'"),
				Semaphore.withPermit(drawing)
			),
			// A picture as the AI sees it: whole and upright, each side at most the 1568 pixels it looks at, and no more pixels in all than asked.
			view: Effect.fn('Media.view')((picture: Image, pixels: number = 1568 * 1568) => {
				const share = `min(1,min(1568/max(iw,ih),sqrt(${pixels}/(iw*ih))))`
				return shrink(picture, `scale='max(1,trunc(iw*${share}))':'max(1,trunc(ih*${share}))'`)
			}, Semaphore.withPermit(viewing)),
			withProcesses,
			workspace
		}
	})
}) {
	static readonly layer = (directory: string) => Layer.effect(this, this.make(directory))
}

export const layerMedia = Layer.unwrap(Effect.map(dataDirectory, Media.layer))
