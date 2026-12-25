import assert from 'node:assert/strict'

import {it} from '@effect/vitest'

import {Array, Effect, Option, Stream, String} from 'effect'

import {Zip} from 'effect/encoding'

import {TicketSource} from './contract.ts'
import {BookingSource} from './import.ts'
import {passBooking} from './pkpass.ts'

function archive(...entries: readonly (Zip.Entry | Zip.ContentEntry)[]) {
	return Stream.fromIterable(entries).pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.mkUint8Array)
}

function printed(pass: Uint8Array) {
	return BookingSource.cases.read.make({
		pass: Option.some(pass),
		source: TicketSource.cases.text.make({text: 'Boarding pass\nRoute: Milano → Roma'}),
		walletPass: true
	})
}

it.effect(
	'reads the Wallet pass JSON from stored, deflated and streamed archives and refuses invalid passes',
	Effect.fnUntraced(function* () {
		const text =
			'{"description":"Boarding pass","authenticationToken":"secret","boardingPass":{"primaryFields":[{"key":"route","label":"Route","value":"Milano → Roma"}]}}'
		// Only the printed fields reach the AI, never the archive's other keys; the pass itself is kept whole as the ticket.
		const icon = Zip.file('icon.png', new Uint8Array(64), {method: 'Store'})
		const stored = yield* archive(icon, Zip.file('pass.json', text, {method: 'Store'}))
		assert.deepStrictEqual(yield* passBooking(stored), printed(stored))
		const deflated = yield* archive(icon, Zip.file('pass.json', text))
		assert.deepStrictEqual(yield* passBooking(deflated), printed(deflated))
		// A streaming writer puts the sizes of a deflated entry after its data.
		const streamed = yield* archive(Zip.fileStream('pass.json', Stream.make(new TextEncoder().encode(text))))
		assert.deepStrictEqual(yield* passBooking(streamed), printed(streamed))
		const large = String.repeat('x', 240_001)
		const invalid = [
			yield* archive(Zip.file('pass.json', '{"generic":{}}')),
			yield* archive(Zip.file('manifest.json', text)),
			yield* archive(Zip.file('pass.json', large)),
			yield* archive(Zip.fileStream('pass.json', Stream.make(new TextEncoder().encode(large)))),
			yield* archive(Zip.file('pass.json', 'not JSON')),
			new TextEncoder().encode('not a ZIP'),
			stored.subarray(0, 40)
		]
		yield* Effect.forEach(invalid, bytes => Effect.flip(passBooking(bytes)), {concurrency: 1})
	})
)

it.effect(
	'takes a field a typed pass leaves blank as one it does not print',
	Effect.fnUntraced(function* () {
		const pass = yield* archive(
			Zip.file(
				'pass.json',
				`{
					"boardingPass": {"transitType": "PKTransitTypeAir"},
					"organizationName": "Example Air",
					"semantics": {
						"airlineCode": "EX", "boardingGroup": "", "confirmationNumber": " ", "departureAirportCode": "MXP",
						"destinationAirportCode": "STN", "duration": 7200, "flightNumber": 12,
						"originalDepartureDate": "2026-11-23T15:30+01:00", "seats": [{"seatNumber": ""}]
					}
				}`
			)
		)
		const booking = yield* passBooking(pass)
		if (!BookingSource.isAnyOf(['typed'])(booking)) return assert.fail('Expected a typed pass')
		assert.deepStrictEqual(
			Array.map(booking.extraction.flights, flight => [flight.boardingGroup, flight.confirmation, flight.seat]),
			[[Option.none(), Option.none(), Option.none()]]
		)
	})
)
