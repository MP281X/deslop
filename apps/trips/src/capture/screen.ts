import {Effect, Number, Option, Schema, Semaphore, String} from 'effect'

import {requireNativeModule} from 'expo'
import {getImageAsync, getStringAsync} from 'expo-clipboard'
import {File} from 'expo-file-system'
import {ImageManipulator, SaveFormat} from 'expo-image-manipulator'
import type {ImageRef} from 'expo-image-manipulator'

import {clipboardOffers, clipboardRevision} from '@deslop/components/native/clipboard'

import {FlightsError, TicketSource, readTicketFile, rejectBookingLink} from '#flights/contract.ts'
import {PickedBooking, finishBookingImage} from '#flights/screen.ts'
import type {TicketSelection} from '#flights/screen.ts'

export type ActivityModule = {
	addListener: (event: 'activityToken', callback: (reply: unknown) => void) => {remove: () => void}
	clipboardMetadata: (classify: boolean, ...answered: [] | [string]) => PromiseLike<unknown>
	device: () => PromiseLike<unknown>
	openDocument: (base64: string, name: string) => PromiseLike<void>
}

export const nativeCall = Effect.fn('Capture.nativeCall')(<A>(read: () => PromiseLike<A>, message: string) =>
	Effect.tryPromise({catch: cause => FlightsError.make({cause: Option.some(cause), message}), try: read})
)

export function decodeReply<S extends Schema.ConstraintDecoder<unknown>>(schema: S, message: string) {
	return (reply: unknown) =>
		Effect.mapError(Schema.decodeUnknownEffect(schema)(reply), cause =>
			FlightsError.make({cause: Option.some(cause), message})
		)
}

// The travel question and notification consent never present over each other.
export const modal = Semaphore.makeUnsafe(1)

function readImage<A>(run: () => PromiseLike<A>) {
	return Effect.tryPromise({
		catch: cause => FlightsError.make({cause: Option.some(cause), message: 'The booking image could not be read.'}),
		try: run
	})
}

type ImageSize = typeof ImageSize.Type

const ImageSize = Schema.Struct({height: Schema.Finite, width: Schema.Finite})

type FileLocation = typeof FileLocation.Type

const FileLocation = Schema.Struct({uri: Schema.String})

type PickedFile = typeof PickedFile.Type

const PickedFile = Schema.Union([
	Schema.Struct({canceled: Schema.Literal(false), result: Schema.instanceOf(File)}),
	Schema.Struct({canceled: Schema.Literal(true), result: Schema.Null})
])

type FileDetails = typeof FileDetails.Type

const FileDetails = Schema.Struct({size: Schema.Finite, type: Schema.String, uri: Schema.String})

// Match the web picker: at most 1800 px on the long side.
const fitted = Effect.fnUntraced(function* (source: ImageRef) {
	const dimensions = yield* decodeReply(ImageSize, 'The booking image could not be read.')(source)
	if (Number.max(dimensions.width, dimensions.height) <= 1800) return source
	const size = dimensions.width >= dimensions.height ? {width: 1800} : {height: 1800}
	return yield* readImage(() => ImageManipulator.manipulate(source).resize(size).renderAsync())
})

const bookingJpeg = Effect.fnUntraced(function* (uri: string) {
	const image = yield* fitted(yield* readImage(() => ImageManipulator.manipulate(uri).renderAsync()))
	return yield* finishBookingImage(
		Effect.acquireUseRelease(
			readImage(() => image.saveAsync({compress: 0.88, format: SaveFormat.JPEG})).pipe(
				Effect.flatMap(decodeReply(FileLocation, 'The booking image could not be read.')),
				Effect.map(saved => new File(saved.uri))
			),
			file => readImage(() => file.bytes()),
			file =>
				Effect.ignore(
					Effect.try({
						catch: cause =>
							FlightsError.make({cause: Option.some(cause), message: 'The temporary image could not be deleted.'}),
						try: () => file.delete()
					}),
					{log: 'Warn', message: 'Trips could not delete its temporary booking image'}
				)
		)
	)
})

const copiedText = nativeCall(getStringAsync, 'The copied booking text could not be read.')

export const clipboard = clipboardOffers<TicketSource, FlightsError>({
	confirm: 'Add',
	modal,
	question: kind => (kind === 'image' ? 'Add copied booking screenshot?' : 'Add copied booking text?'),
	read: Effect.fnUntraced(function* (kind) {
		if (kind === 'image') {
			const image = yield* nativeCall(() => getImageAsync({format: 'png'}), 'The copied screenshot could not be read.')
			if (image === null) return Option.none()
			return Option.some(
				yield* Effect.mapError(TicketSource.cases.image.makeEffect({image: yield* bookingJpeg(image.data)}), cause =>
					FlightsError.make({cause: Option.some(cause), message: 'Choose an image up to 4 MB.'})
				)
			)
		}
		const text = String.trim(yield* copiedText)
		if (String.isEmpty(text)) return Option.none()
		yield* Effect.mapError(rejectBookingLink(text), cause =>
			FlightsError.make({cause: Option.some(cause), message: 'Copy booking text, not a link.'})
		)
		return Option.some(
			yield* Effect.mapError(TicketSource.cases.text.makeEffect({text}), cause =>
				FlightsError.make({cause: Option.some(cause), message: 'Paste booking text, up to 60,000 characters.'})
			)
		)
	}),
	revision: clipboardRevision((classify, ...answered) =>
		requireNativeModule<ActivityModule>('TripsActivity').clipboardMetadata(classify, ...answered)
	)
})

export const chooseTicket = Effect.gen(function* () {
	const message = 'The booking file could not be opened.'
	const picked = yield* Effect.flatMap(
		nativeCall(() => File.pickFileAsync({mimeTypes: ['image/*', 'application/pdf']}), message),
		decodeReply(PickedFile, message)
	)
	if (picked.canceled) return Option.none<TicketSelection>()
	const file = picked.result
	return Option.some(
		new PickedBooking(
			Effect.flatMap(decodeReply(FileDetails, message)(file), details =>
				readTicketFile(details, {
					image: bookingJpeg(details.uri),
					imageError: 'The booking image could not be read.',
					pdf: nativeCall(() => file.bytes(), 'The booking PDF could not be read.')
				})
			),
			Option.none()
		)
	)
})
