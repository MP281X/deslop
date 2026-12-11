import {
	Array,
	DateTime,
	Duration,
	Effect,
	Function,
	HashMap,
	HashSet,
	Layer,
	Option,
	Random,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import {Command, Component} from 'effect/ui'

import type {CompletedFileError, CompletedFiles} from '@deslop/runtime/iphone/completed-files'

import {Manifest} from '#chapters/contract.ts'
import type {PageAddress} from '#chapters/shared.ts'
import {PageDevice, PageDeviceError} from '#chapters/shared.ts'

// Keep the bytes rendered by this page until its view leaves the strip.
const downloadPageFile = Effect.fnUntraced(function* (device: PageDevice['Service'], page: PageAddress) {
	const id = yield* Random.nextInt

	return yield* Effect.timeoutOrElse(
		(yield* Effect.acquireRelease(
			Effect.try({catch: cause => PageDeviceError.make({cause, network: false}), try: () => device.stage(id)}),
			staged =>
				Effect.ignore(Effect.try({catch: cause => PageDeviceError.make({cause, network: false}), try: staged.remove}), {
					log: 'Warn'
				})
		)).open(page),
		{
			duration: '20 seconds',
			orElse: () => Effect.fail(PageDeviceError.make({cause: 'The page timed out.', network: true}))
		}
	)
})

export const PageLocation = {index: Schema.Natural, renderer: Schema.Natural, src: Schema.String}

// A page that did not come is asked for again after this long, twice as long each time up to the longest.
const FIRST_RETRY = Duration.seconds(2)
const LONGEST_RETRY = Duration.minutes(1)

type Downloaded = PageAddress & {index: number; network: boolean; renderer: number; uri: Option.Option<string>}

function downloaded(
	device: PageDevice['Service'],
	page: PageAddress & {index: number; renderer: number},
	wait: Duration.Duration
): Stream.Stream<Downloaded> {
	return Stream.unwrap(
		downloadPageFile(device, page).pipe(
			Effect.match({
				onFailure: error => ({...page, network: error.network, uri: Option.none<string>()}),
				onSuccess: uri => ({...page, network: false, uri: Option.some(uri)})
			}),
			Effect.map(found =>
				Option.isSome(found.uri)
					? Stream.concat(Stream.make(found), Stream.never)
					: Stream.concat(
							Stream.make(found),
							Stream.unwrap(
								Effect.as(
									Effect.sleep(wait),
									downloaded(device, page, pipe(wait, Duration.times(2), Duration.min(LONGEST_RETRY)))
								)
							)
						)
			)
		)
	)
}

// The web's ticks to ask again for a page that has not drawn, at the same waits.
export const pageRetries = Stream.mapEffect(
	Stream.iterate(FIRST_RETRY, wait => pipe(wait, Duration.times(2), Duration.min(LONGEST_RETRY))),
	Effect.sleep
)

// A page's file, downloaded again after a wait when the last one did not decode.
export function downloadPage(page: PageAddress & {attempt: number; index: number; renderer: number}) {
	return Stream.unwrap(
		Effect.map(
			Effect.serviceOption(PageDevice),
			Option.match({
				onNone: () => Stream.empty,
				onSome: device =>
					page.attempt === 0
						? downloaded(device, page, FIRST_RETRY)
						: Stream.unwrap(
								Effect.as(
									Effect.sleep(pipe(FIRST_RETRY, Duration.times(2 ** (page.attempt - 1)), Duration.min(LONGEST_RETRY))),
									downloaded(device, page, FIRST_RETRY)
								)
							)
			})
		)
	)
}

export const DecodedPage = Command.make(
	'Opm/DecodedPage',
	{args: {success: Schema.Boolean, uri: Schema.String}},
	request =>
		Effect.serviceOption(PageDevice).pipe(
			Effect.flatMap(
				Option.match({
					onNone: () => Effect.void,
					onSome: device => device.decoded(request.uri, {success: request.success})
				})
			),
			Effect.ignore({log: 'Warn'}),
			Effect.as(Component.noop)
		)
)

type NativeArt = typeof NativeArt.Type
export const NativeArt = Schema.Struct({
	// How often each page's file failed to decode, so its next download waits longer.
	attempts: Schema.HashMap(Schema.String, Schema.Natural),
	native: Schema.Boolean,
	nativeFiles: Schema.HashMap(
		Schema.Natural,
		Schema.Struct({network: Schema.Boolean, src: Schema.String, uri: Schema.OptionFromUndefinedOr(Schema.String)})
	),
	nativeLoaded: Schema.HashSet(Schema.Natural),
	renderer: Schema.Natural
})

export function newRenderer<Model extends NativeArt>(model: Model) {
	return {...model, nativeFiles: HashMap.empty(), nativeLoaded: HashSet.empty(), renderer: model.renderer + 1}
}

export function nativeFile(model: NativeArt, index: number, src: string) {
	return pipe(
		model.nativeFiles,
		HashMap.get(index),
		Option.filter(file => file.src === src)
	)
}

export function pageAspect(width: number, height: number) {
	if (height <= 0) return 0
	return width / height
}

// A response that starts but never finishes won't give the reader a load or error event.
export function pageImage(aspects: Stream.Stream<number>) {
	return aspects.pipe(
		Stream.runHead,
		Effect.timeoutOrElse({duration: '20 seconds', orElse: Function.constant(Effect.succeedNone)}),
		Effect.map(Option.getOrElse(Function.constant(0)))
	)
}

const MIME_EXTENSIONS = HashMap.fromIterable([
	['image/gif', 'gif'],
	['image/jpeg', 'jpg'],
	['image/png', 'png'],
	['image/webp', 'webp']
])

type Marker = typeof Marker.Type
const Marker = Schema.fromJsonString(Schema.Tuple([Schema.Option(Schema.Finite), Schema.Array(Schema.String)]))

const asPageFileError = Effect.mapError((error: CompletedFileError) =>
	PageDeviceError.make({cause: error.cause, network: error.network})
)

export function layerPageFiles(
	files: CompletedFiles,
	actions: {reopenDefault: PageDevice['Service']['reopenDefault']}
) {
	const device: PageDevice['Service'] = {
		...actions,
		decoded: (uri, options) => asPageFileError(files.decoded(uri, options)),
		manifest: Effect.fnUntraced(function* (manifest) {
			if (!Manifest.isAnyOf(['Selected'])(manifest)) {
				return yield* asPageFileError(files.revise(manifest.key, Option.none()))
			}
			const stamp = yield* Effect.mapError(
				Schema.encodeEffect(Marker)([Option.map(manifest.revision, DateTime.toEpochMillis), manifest.chapter.pages]),
				cause => PageDeviceError.make({cause, network: false})
			)
			yield* asPageFileError(
				files.revise(manifest.key, Option.some({accepts: (slot, src) => manifest.chapter.pages[slot] === src, stamp}))
			)
		}),
		stage: id => {
			const stage = files.stage(id)
			return {
				open: page =>
					asPageFileError(
						stage.open({
							group: page.chapter,
							name: type =>
								pipe(
									String.split(new URL(page.src).pathname, '/'),
									Array.last,
									Option.filter(name =>
										Option.isSome(String.match(name, /^[a-z0-9._-]{1,120}\.(?:avif|gif|heic|jpe?g|png|webp)$/iu))
									),
									Option.getOrElse(
										() =>
											`Page ${page.page + 1}.${pipe(MIME_EXTENSIONS, HashMap.get(type), Option.getOrElse(Function.constant('img')))}`
									)
								),
							slot: page.page,
							src: page.src
						})
					),
				remove: stage.remove
			}
		}
	}
	return Layer.effect(PageDevice, Effect.as(files.prepare, device))
}
