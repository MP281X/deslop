import {assert, it} from '@effect/vitest'

import {Effect, Number, Ref, Result, pipe, Option} from 'effect'

import {FlightsError, IMAGE_BYTES, TicketSource, readTicketFile} from './contract.ts'

const IMAGE_ERROR = 'The booking image is too large.'
const PDF_TYPE = 'application/pdf'

it.effect(
	'reads only the selected format once and returns the bytes as a ticket',
	Effect.fnUntraced(function* () {
		const reads = yield* Ref.make(0)
		const pdf = new Uint8Array([37, 80, 68, 70])
		const ticket = yield* readTicketFile(
			{size: pdf.length, type: PDF_TYPE},
			{
				image: Effect.die('The PDF was treated as an image.'),
				imageError: IMAGE_ERROR,
				pdf: pipe(reads, Ref.update(Number.increment), Effect.as(pdf))
			}
		)
		assert.deepStrictEqual(ticket, TicketSource.cases.pdf.make({pdf}))
		assert.strictEqual(yield* Ref.get(reads), 1)
	})
)

it.effect(
	'uses the bytes read, not the picker size, to accept a ticket',
	Effect.fnUntraced(function* () {
		const readWrongSize = {
			image: Effect.succeed(new Uint8Array(IMAGE_BYTES + 1)),
			imageError: IMAGE_ERROR,
			pdf: Effect.succeed(new Uint8Array())
		}
		const pdf = yield* Effect.result(readTicketFile({size: 4, type: PDF_TYPE}, readWrongSize))
		const image = yield* Effect.result(readTicketFile({size: 4, type: 'image/png'}, readWrongSize))
		assert.strictEqual(Result.isFailure(pdf) && pdf.failure.message, 'The booking PDF could not be read.')
		assert.strictEqual(Result.isFailure(image) && image.failure.message, IMAGE_ERROR)
		const shrunk = new Uint8Array([255, 216, 255])
		assert.deepStrictEqual(
			yield* readTicketFile(
				{size: IMAGE_BYTES + 1, type: 'image/jpeg'},
				{...readWrongSize, image: Effect.succeed(shrunk)}
			),
			TicketSource.cases.image.make({image: shrunk})
		)
	})
)

it.effect(
	'refuses an out-of-range file before reading and preserves a host read error',
	Effect.fnUntraced(function* () {
		const unreadable = FlightsError.make({cause: Option.none(), message: 'The booking PDF could not be read.'})
		const read = {
			image: Effect.die('The PDF was treated as an image.'),
			imageError: IMAGE_ERROR,
			pdf: Effect.fail(unreadable)
		}
		const tooLarge = yield* Effect.result(readTicketFile({size: IMAGE_BYTES + 1, type: PDF_TYPE}, read))
		const failure = yield* Effect.result(readTicketFile({size: 4, type: PDF_TYPE}, read))
		assert.strictEqual(Result.isFailure(tooLarge) && tooLarge.failure.message, 'Choose an image or PDF up to 4 MB.')
		assert.strictEqual(Result.isFailure(failure) && failure.failure, unreadable)
	})
)
