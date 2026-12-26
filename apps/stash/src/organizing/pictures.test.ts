import {assert, it} from '@effect/vitest'

import {Array, Context, Deferred, Effect, Layer, Ref} from 'effect'

import {pictureReader} from './pictures.ts'

import {Image, NotesError} from '#notes/contract.ts'
import {PictureSource} from '#sources/document.ts'
import {Sources} from '#sources/server.ts'

it.effect(
	'keeps the first pictures that fit in document order, whichever arrives first, and the words of the others',
	Effect.fnUntraced(function* () {
		const slow = yield* Deferred.make<void>()
		const context = yield* Layer.build(
			Layer.mock(Sources, {
				image: Effect.fnUntraced(function* (url) {
					// The first waits for the last, so it only answers when they load together.
					if (url === 'first') yield* Deferred.await(slow)
					if (url === 'last') yield* Deferred.succeed(slow, undefined)
					if (url === 'gone') return yield* NotesError.make({message: 'Gone.'})
					return Image.make({bytes: new Uint8Array((url === 'large' ? 12 : 9) * 1024 * 1024), type: 'image/png'})
				})
			})
		)
		const told = yield* Ref.make(Array.empty<number>())
		const found = yield* (yield* pictureReader(Context.get(context, Sources)))(
			() =>
				Effect.succeed({
					markdown:
						'![Made](picture:0) ![First](picture:1) ![Gone](picture:2) ![Large](picture:3) ![Next](picture:4) ![Last](picture:5)',
					sources: [
						PictureSource.cases.Made.make({bytes: new Uint8Array(20 * 1024 * 1024), type: 'image/jpeg'}),
						...Array.map(['first', 'gone', 'large', 'next', 'last'], url => PictureSource.cases.Web.make({url}))
					]
				}),
			firsts => Ref.update(told, Array.append(firsts.length))
		)
		assert.strictEqual(found.markdown, '![Made](picture:0) ![First](picture:1) Gone Large ![Next](picture:2) Last')
		assert.strictEqual(found.pictures.length, 3)
		assert.deepStrictEqual(yield* Ref.get(told), [1, 2])
	})
)
