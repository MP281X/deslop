import {assert, it} from '@effect/vitest'

import {Array, Context, Effect, Layer, Ref} from 'effect'

import {pictureReader} from './pictures.ts'

import {Image} from '#notes/contract.ts'
import {PictureSource} from '#sources/document.ts'
import {Sources} from '#sources/server.ts'

it.effect(
	'shares the byte allowance in document order and keeps words for omitted pictures',
	Effect.fnUntraced(function* () {
		const bytes = new Uint8Array(20 * 1024 * 1024)
		const budgets = yield* Ref.make(Array.empty<number>())
		const context = yield* Layer.build(
			Layer.mock(Sources, {
				image: Effect.fnUntraced(function* (_url, remaining) {
					yield* Ref.update(budgets, Array.append(remaining))
					return Image.make({bytes, type: 'image/png'})
				})
			})
		)
		const read = yield* pictureReader(Context.get(context, Sources))
		const remote = PictureSource.cases.Web.make({url: 'https://example.com/image'})
		const found = yield* read({
			markdown: '![First](picture:0) ![Next](picture:1) ![Last](picture:2)',
			sources: [PictureSource.cases.Made.make({bytes, type: 'image/jpeg'}), remote, remote]
		})
		assert.strictEqual(found.markdown, '![First](picture:0) ![Next](picture:1) Last')
		assert.strictEqual(found.pictures.length, 2)
		assert.deepStrictEqual(yield* Ref.get(budgets), [bytes.byteLength])
	})
)
