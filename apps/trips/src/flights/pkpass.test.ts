import assert from 'node:assert/strict'

import {it} from '@effect/vitest'

import {Effect, Stream, String} from 'effect'

import {Zip} from 'effect/encoding'

import {TicketSource} from './contract.ts'
import {BookingSource} from './import.ts'
import {passBooking} from './pkpass.ts'

function archive(...entries: readonly (Zip.Entry | Zip.ContentEntry)[]) {
	return Stream.fromIterable(entries).pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.mkUint8Array)
}

it.effect(
	'reads the Wallet pass JSON from stored, deflated and streamed archives and refuses invalid passes',
	Effect.fnUntraced(function* () {
		const text =
			'{"description":"Boarding pass","authenticationToken":"secret","boardingPass":{"primaryFields":[{"key":"route","label":"Route","value":"Milano → Roma"}]}}'
		// Only the printed fields reach the AI, never the archive's other keys.
		const printed = BookingSource.cases.read.make({
			source: TicketSource.cases.text.make({text: 'Boarding pass\nRoute: Milano → Roma'}),
			walletPass: true
		})
		const icon = Zip.file('icon.png', new Uint8Array(64), {method: 'Store'})
		assert.deepStrictEqual(
			yield* passBooking(yield* archive(icon, Zip.file('pass.json', text, {method: 'Store'}))),
			printed
		)
		assert.deepStrictEqual(yield* passBooking(yield* archive(icon, Zip.file('pass.json', text))), printed)
		// A streaming writer puts the sizes of a deflated entry after its data.
		assert.deepStrictEqual(
			yield* passBooking(yield* archive(Zip.fileStream('pass.json', Stream.make(new TextEncoder().encode(text))))),
			printed
		)
		assert.match(
			(yield* Effect.flip(passBooking(yield* archive(Zip.file('pass.json', '{"generic":{}}'))))).message,
			/prints no booking/u
		)
		assert.match(
			(yield* Effect.flip(passBooking(yield* archive(Zip.file('manifest.json', text))))).message,
			/no pass.json/u
		)
		const large = String.repeat('x', 240_001)
		assert.match((yield* Effect.flip(passBooking(yield* archive(Zip.file('pass.json', large))))).message, /too large/u)
		assert.match(
			(yield* Effect.flip(
				passBooking(yield* archive(Zip.fileStream('pass.json', Stream.make(new TextEncoder().encode(large)))))
			)).message,
			/too large/u
		)
		yield* Effect.flip(passBooking(yield* archive(Zip.file('pass.json', 'not JSON'))))
		assert.match((yield* Effect.flip(passBooking(new TextEncoder().encode('not a ZIP')))).message, /not a valid ZIP/u)
		yield* Effect.flip(passBooking((yield* archive(Zip.file('pass.json', text))).subarray(0, 40)))
	})
)
