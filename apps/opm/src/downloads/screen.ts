import {Command, Component, Mount} from '@effect/ui'

import {
	Array,
	DateTime,
	Effect,
	Function,
	HashMap,
	Layer,
	Option,
	Schema,
	String,
	pipe,
	HashSet,
	Random,
	Stream
} from 'effect'

import type {CompletedFileError, CompletedFiles} from '@deslop/runtime/iphone/completed-files'

import {Manifest} from '#chapters/contract.ts'
import {PageDevice, PageDeviceError, PageAddress} from '#chapters/shared.ts'

type PageAction = typeof PageAction.Type
export const PageAction = Schema.Literals(['copy', 'share'])

function pageError(cause: unknown) {
	if (Schema.is(PageDeviceError)(cause)) return cause
	return PageDeviceError.make({cause, network: false})
}

// Keep the bytes rendered by this page until its view leaves the strip.
const downloadPageFile = Effect.fnUntraced(function* (device: PageDevice['Service'], page: PageAddress) {
	const id = yield* Random.nextInt

	return yield* Effect.timeoutOrElse(
		(yield* Effect.acquireRelease(Effect.try({catch: pageError, try: () => device.stage(id)}), staged =>
			Effect.ignore(Effect.try({catch: pageError, try: staged.remove}), {log: 'Warn'})
		)).open(page),
		{
			duration: '20 seconds',
			orElse: () => Effect.fail(PageDeviceError.make({cause: 'The page timed out.', network: true}))
		}
	)
})

const usePageFile = Effect.fnUntraced(function* (device: PageDevice['Service'], action: PageAction, uri: string) {
	if (action === 'copy') {
		const image = yield* Effect.tryPromise({catch: pageError, try: () => device.read(uri)})
		yield* Effect.tryPromise({catch: pageError, try: () => device.copy(image)})
	} else {
		yield* Effect.tryPromise({catch: pageError, try: () => device.share(uri)})
	}
})

export const PageLocation = {index: Schema.Natural, renderer: Schema.Natural, src: Schema.String}

export const DownloadPage = Mount.makeStream(
	'Opm/DownloadPage',
	{args: {...PageAddress.fields, ...PageLocation}},
	(_node, page) =>
		Stream.unwrap(
			Effect.flatMap(
				Effect.serviceOption(PageDevice),
				Option.match({
					onNone: () => Effect.succeed(Stream.empty),
					onSome: Effect.fnUntraced(function* (device) {
						return Stream.concat(
							Stream.make(
								yield* Effect.match(downloadPageFile(device, page), {
									onFailure: error => ({...page, network: error.network, uri: undefined}),
									onSuccess: uri => ({...page, network: false, uri})
								})
							),
							Stream.never
						)
					})
				})
			)
		)
)

export const UsePage = Command.make('Opm/UsePage', {args: {action: PageAction, uri: Schema.String}}, request =>
	pipe(
		Effect.serviceOption(PageDevice),
		Effect.flatMap(device =>
			Option.match(device, {
				onNone: () => Effect.void,
				onSome: found => Effect.ignore(usePageFile(found, request.action, request.uri), {log: 'Warn'})
			})
		),
		Effect.as(Component.noop)
	)
)

export const DecodedPage = Command.make(
	'Opm/DecodedPage',
	{args: {success: Schema.Boolean, uri: Schema.String}},
	request =>
		pipe(
			Effect.serviceOption(PageDevice),
			Effect.flatMap(
				Option.match({onNone: () => Effect.void, onSome: device => device.decoded(request.uri, request.success)})
			),
			Effect.ignore({log: 'Warn'}),
			Effect.as(Component.noop)
		)
)

type NativeArt = typeof NativeArt.Type
export const NativeArt = Schema.Struct({
	native: Schema.Boolean,
	nativeFiles: Schema.HashMap(
		Schema.Natural,
		Schema.Struct({network: Schema.Boolean, src: Schema.String, uri: Schema.UndefinedOr(Schema.String)})
	),
	nativeLoaded: Schema.HashSet(Schema.Natural),
	renderer: Schema.Natural
})

export function newRenderer<Model extends NativeArt>(model: Model) {
	return {...model, nativeFiles: HashMap.empty(), nativeLoaded: HashSet.empty(), renderer: model.renderer + 1}
}

export function nativeFile(model: NativeArt, index: number, src: string) {
	return pipe(
		HashMap.get(model.nativeFiles, index),
		Option.filter(file => file.src === src),
		Option.getOrUndefined
	)
}

export function pageAspect(width: number, height: number) {
	if (height <= 0) return 0
	return width / height
}

// A response that starts but never finishes won't give the reader a load or error event.
export function pageImage(aspects: Stream.Stream<number>) {
	return pipe(
		aspects,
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
	actions: {
		copy: PageDevice['Service']['copy']
		reopenDefault: PageDevice['Service']['reopenDefault']
		share: PageDevice['Service']['share']
	}
) {
	const device: PageDevice['Service'] = {
		...actions,
		decoded: (uri, success) => asPageFileError(files.decoded(uri, success)),
		manifest: Effect.fnUntraced(function* (manifest) {
			if (!Manifest.isAnyOf(['Selected'])(manifest)) return yield* asPageFileError(files.revise(manifest.key))
			const stamp = yield* Effect.mapError(
				Schema.encodeEffect(Marker)([Option.map(manifest.revision, DateTime.toEpochMillis), manifest.chapter.pages]),
				cause => PageDeviceError.make({cause, network: false})
			)
			yield* asPageFileError(
				files.revise(manifest.key, {accepts: (slot, src) => manifest.chapter.pages[slot] === src, stamp})
			)
		}),
		read: files.read,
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
										Option.isSome(String.match(/^[a-z0-9._-]{1,120}\.(?:avif|gif|heic|jpe?g|png|webp)$/iu)(name))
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
