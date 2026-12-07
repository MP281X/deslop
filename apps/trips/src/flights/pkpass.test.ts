import assert from 'node:assert/strict'

import {it} from '@effect/vitest'

import {Effect, Stream, String} from 'effect'

import {Zip} from 'effect/encoding'

import {passText} from './pkpass.ts'

function archive(...entries: readonly (Zip.Entry | Zip.ContentEntry)[]) {
	return Stream.fromIterable(entries).pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.mkUint8Array)
}

it.effect(
	'reads the Wallet pass JSON from stored, deflated and streamed archives and refuses invalid passes',
	Effect.fnUntraced(function* () {
		const text = '{"description":"Boarding pass","boardingPass":{"primaryFields":[{"value":"Milano → Roma"}]}}'
		const icon = Zip.file('icon.png', new Uint8Array(64), {method: 'Store'})
		assert.deepStrictEqual(yield* passText(yield* archive(icon, Zip.file('pass.json', text, {method: 'Store'}))), {
			boardingPass: true,
			text
		})
		assert.deepStrictEqual(yield* passText(yield* archive(icon, Zip.file('pass.json', text))), {
			boardingPass: true,
			text
		})
		// A streaming writer puts the sizes of a deflated entry after its data.
		assert.deepStrictEqual(
			yield* passText(yield* archive(Zip.fileStream('pass.json', Stream.make(new TextEncoder().encode(text))))),
			{boardingPass: true, text}
		)
		assert.deepStrictEqual(yield* passText(yield* archive(Zip.file('pass.json', '{"generic":{}}'))), {
			boardingPass: false,
			text: '{"generic":{}}'
		})
		assert.match(
			(yield* Effect.flip(passText(yield* archive(Zip.file('manifest.json', text))))).message,
			/no pass.json/u
		)
		const large = String.repeat('x', 240_001)
		assert.match((yield* Effect.flip(passText(yield* archive(Zip.file('pass.json', large))))).message, /too large/u)
		assert.match(
			(yield* Effect.flip(
				passText(yield* archive(Zip.fileStream('pass.json', Stream.make(new TextEncoder().encode(large)))))
			)).message,
			/too large/u
		)
		yield* Effect.flip(passText(yield* archive(Zip.file('pass.json', 'not JSON'))))
		assert.match((yield* Effect.flip(passText(new TextEncoder().encode('not a ZIP')))).message, /not a valid ZIP/u)
		yield* Effect.flip(passText((yield* archive(Zip.file('pass.json', text))).subarray(0, 40)))
	})
)
