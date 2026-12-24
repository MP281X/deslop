import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {
	Number,
	Array,
	Context,
	Deferred,
	Effect,
	Exit,
	FileSystem,
	Layer,
	Option,
	Path,
	Ref,
	Scope,
	Stream,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {Reader} from './read.ts'
import {layerOrganizing} from './server.ts'

import {Listing} from '#listing/server.ts'
import {Media} from '#media/server.ts'
import {Capture, Extraction, Image, NoteId, Organization, TagName} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {Pages} from '#rules/server.ts'
import {Sources} from '#sources/server.ts'
import {Organizer, Spent} from '#tags/server.ts'
import {Transcripts} from '#transcripts/server.ts'

const NOTE = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01')
const OTHER = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c02')
// The paid steps asked for across both server starts: two rounds of choosing links, then organizing.
type Asked = {readonly choose: number; readonly organize: number}

// One server start over the same folder and database, with the extractors and the AI stood in; the first start stops while it fetches the post's picture, between choosing links and organizing.
const serve = Effect.fnUntraced(function* (
	folder: string,
	asked: Ref.Ref<Asked>,
	picture: Option.Option<Deferred.Deferred<void>>
) {
	const scope = yield* Scope.make()
	const context = yield* Layer.buildWithScope(
		layerOrganizing.pipe(
			Layer.provideMerge(Layer.mergeAll(Listing.layer, Reader.layer, Pages.layer)),
			Layer.provideMerge(Notes.layer(folder)),
			Layer.provideMerge(
				Layer.merge(SqliteClient.layer({filename: (yield* Path.Path).join(folder, 'stash.db')}), Reactivity.layer)
			),
			Layer.provide([
				Runs.layer,
				Layer.mock(Sources, {
					extract: link =>
						Effect.succeed(
							Extraction.make({
								author: Option.none(),
								image: Option.none(),
								text: 'Intro\n\n![Chart](https://example.com/chart.png)\n\nSee [Docs](https://example.com/docs).',
								title: 'An article',
								url: link,
								video: Option.none()
							})
						),
					image: () =>
						Option.match(picture, {
							onNone: () => Effect.succeed(Image.make({bytes: new Uint8Array([7]), type: 'image/png'})),
							onSome: fetching => Effect.andThen(Deferred.succeed(fetching, undefined), Effect.never)
						})
				}),
				Layer.mock(Organizer, {
					choose: () =>
						pipe(
							asked,
							Ref.update(was => ({...was, choose: Number.increment(was.choose)})),
							Effect.as({chosen: [], spent: Spent.none})
						),
					organize: () =>
						pipe(
							asked,
							Ref.update(was => ({...was, organize: Number.increment(was.organize)})),
							Effect.as({
								organization: Organization.make({
									definitions: [],
									lessons: [],
									summary: 'Summary',
									tags: [TagName.make('interface')],
									title: 'An article'
								}),
								spent: Spent.none
							})
						)
				}),
				Layer.mock(Media, {view: image => Effect.succeed(new Uint8Array(image.bytes))}),
				Layer.mock(Transcripts, {})
			])
		),
		scope
	)
	const notes = Context.get(context, Notes)
	return {
		notes,
		reader: Context.get(context, Reader),
		scope,
		settled: (id: NoteId) =>
			Context.get(context, Listing)
				.events(Option.none())
				.pipe(
					Stream.mapEffect(() => notes.get(id)),
					Stream.filter(found => found.status !== 'organizing'),
					Stream.runHead,
					Effect.flatMap(Effect.fromOption)
				)
	}
})

it.layer(NodeServices.layer)(test => {
	test.effect(
		'resumes a read a restart cut short without asking again for the steps it finished',
		Effect.fnUntraced(function* () {
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const asked = yield* Ref.make<Asked>({choose: 0, organize: 0})
			const fetching = yield* Deferred.make<void>()
			const first = yield* serve(folder, asked, Option.some(fetching))
			yield* first.notes.capture(Capture.make({id: NOTE, text: 'https://example.com/article'}))
			yield* Deferred.await(fetching)
			// Another note saved meanwhile takes only its own answers with it.
			yield* first.notes.capture(Capture.make({id: OTHER, text: 'Only words'}))
			assert.strictEqual((yield* first.settled(OTHER)).status, 'ready')
			yield* Scope.close(first.scope, Exit.void)
			assert.deepStrictEqual(yield* Ref.get(asked), {choose: 2, organize: 1})

			const second = yield* serve(folder, asked, Option.none())
			const note = yield* second.settled(NOTE)
			yield* Scope.close(second.scope, Exit.void)
			assert.strictEqual(note.status, 'ready')
			assert.deepStrictEqual(yield* Ref.get(asked), {choose: 2, organize: 2})
			assert.isTrue(Array.isReadonlyArrayNonEmpty(Option.toArray(note.document)))
			const third = yield* serve(folder, asked, Option.none())
			assert.deepStrictEqual((yield* third.notes.picture(NOTE, 0)).image.bytes, new Uint8Array([7]))
			assert.deepStrictEqual(yield* Ref.get(asked), {choose: 2, organize: 2})
			// The answers went with the save, so a new read asks for its own.
			yield* third.reader.readWhole(note, yield* third.notes.revision(NOTE))
			assert.deepStrictEqual(yield* Ref.get(asked), {choose: 4, organize: 3})
			yield* Scope.close(third.scope, Exit.void)
		})
	)
})
