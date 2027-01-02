import {Array, Effect, Match, Option, Schema, String, Struct, pipe} from 'effect'

import {HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {checkShareOwner, route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'

import type {NotesError} from './contract.ts'
import {Capture, FileType, NoteId, NotesRpcs} from './contract.ts'
import {SiteIcons} from './icons.ts'
import {Notes} from './server.ts'

import {Listing} from '#listing/server.ts'
import {Media} from '#media/server.ts'

export const notesHandlers = NotesRpcs.toLayer(
	Effect.gen(function* () {
		const notes = yield* Notes
		const listing = yield* Listing

		return NotesRpcs.of({
			'notes.capture': input => Effect.map(notes.capture(input), Struct.get('id')),
			'notes.events': input => listing.events(input.held),
			'notes.page': input => listing.page(input.id),
			'notes.remove': input => notes.remove(input.id),
			'notes.retry': input => notes.retry(input.id)
		})
	})
)

const pictureParams = HttpRouter.schemaPathParams(
	Schema.Struct({id: NoteId, position: Schema.FiniteFromString.check(Schema.isInt())})
)

const siteParam = HttpRouter.schemaPathParams(Schema.Struct({site: Schema.String}))

const noteIdParam = HttpRouter.schemaPathParams(Schema.Struct({id: NoteId}))

// A share the server can never take, or a picture it does not have, answers with a 4xx status, which the share extension keeps for Retry instead of sending it again; storage failures stay 500, which it retries.
function refusal(error: NotesError) {
	return Option.match(error.reason, {
		onNone: () => Effect.fail(error),
		onSome: reason =>
			pipe(
				Match.value(reason),
				Match.when('Invalid', () => Effect.succeed(HttpServerResponse.text(error.message, {status: 422}))),
				Match.when('Removed', () => Effect.succeed(HttpServerResponse.text(error.message, {status: 410}))),
				Match.orElse(() => Effect.fail(error))
			)
	})
}

// The share extension sends captures and photos over HTTP, and the pages show pictures from here.
export const notesHttp = layerHttp(
	Effect.gen(function* () {
		const notes = yield* Notes
		const icons = yield* SiteIcons
		const media = yield* Media
		const capture = Effect.catchTags(
			Effect.gen(function* () {
				const mismatch = yield* checkShareOwner
				if (Option.isSome(mismatch)) return mismatch.value
				yield* notes.capture(yield* HttpServerRequest.schemaBodyJson(Capture))
				return HttpServerResponse.empty({status: 204})
			}),
			{
				NotesError: refusal,
				SchemaError: () =>
					Effect.succeed(HttpServerResponse.text('The share is not a note Stash can read.', {status: 422}))
			}
		)
		const file = Effect.catchTag(
			Effect.gen(function* () {
				const mismatch = yield* checkShareOwner
				if (Option.isSome(mismatch)) return mismatch.value
				const request = yield* HttpServerRequest.HttpServerRequest
				const type = pipe(request.headers['content-type'] ?? '', String.split(';'), Array.headNonEmpty, String.trim)
				if (!Schema.is(FileType)(type)) {
					return HttpServerResponse.text('Share a link, text or a JPEG photo.', {status: 422})
				}
				const saved = yield* notes.captureFile({body: request.stream, id: (yield* noteIdParam).id, type})
				return HttpServerResponse.empty({status: saved.inserted ? 201 : 204})
			}),
			'NotesError',
			refusal
		)
		const picture = Effect.catchTag(
			Effect.gen(function* () {
				const params = yield* pictureParams
				const query = yield* HttpServerRequest.schemaSearchParams(
					Schema.Struct({
						// A wall's tile asks for a small copy.
						size: Schema.OptionFromOptionalKey(Schema.Literal('wall')),
						v: Schema.OptionFromOptionalKey(Schema.String)
					})
				)
				const found = yield* notes.picture(params.id, params.position, {
					draw: Option.as(query.size, {as: 'wall' as const, make: media.tile}),
					revision: query.v
				})
				return HttpServerResponse.uint8Array(found.image.bytes, {
					contentType: found.image.type,
					// An address that names the read its picture is from never changes, so a device shows it again without asking, also offline. A whole one in a small one's place gives way to it soon.
					headers: {
						'cache-control':
							Option.isSome(query.v) && Option.isSome(query.size) === found.small
								? 'private, max-age=31536000, immutable'
								: 'private, max-age=300'
					}
				})
			}),
			'NotesError',
			refusal
		)
		return [
			route.user('POST', '/api/capture', capture),
			route.user('POST', '/api/files/:id', file),
			route.user(
				'GET',
				'/api/icons/:site',
				Effect.gen(function* () {
					const query = yield* HttpServerRequest.schemaSearchParams(Schema.Struct({v: Schema.String}))
					const icon = yield* icons.read((yield* siteParam).site, query.v)
					if (Option.isNone(icon)) return HttpServerResponse.empty({status: 404})
					// Its address names its content, so it never changes.
					return HttpServerResponse.uint8Array(icon.value, {
						contentType: 'image/png',
						headers: {'cache-control': 'private, max-age=31536000, immutable'}
					})
				})
			),
			route.user('GET', '/api/notes/:id/pictures/:position', picture)
		]
	})
)
