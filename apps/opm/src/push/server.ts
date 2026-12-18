import type {Schema} from 'effect'
import {String, Struct, Array, Context, Effect, Function, Layer, Option} from 'effect'

import type {SqlError} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import {countOf} from '@deslop/components/format'
import {Apns} from '@deslop/runtime/server/apns'
import {ApnsAnswer, Device, apnsSize, tooLargeAnswer} from '@deslop/runtime/shared/apns'

import {keyOf, ChapterIdentity, SERIES_NAMES, chapterTitle} from '#chapters/contract.ts'
import type {Chapter} from '#chapters/contract.ts'
import {ChapterDelivery, PushError} from '#push/contract.ts'

// What a release says when its source gives the chapter no name.
const NEW_CHAPTER = 'New English chapter'

function asPushError(message: string) {
	return Effect.mapError((cause: SqlError.SqlError | Schema.SchemaError) =>
		PushError.make({cause: Option.some(cause), message})
	)
}

export class Push extends Context.Service<Push>()('@deslop/opm/push/server/Push', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const apns = yield* Apns
		const saveDevice = SqlSchema.void({
			Request: Device.insert,
			execute: row =>
				sql`INSERT INTO devices ${sql.insert(row)} ON CONFLICT (token) DO UPDATE SET bundle = excluded.bundle, kind = excluded.kind`
		})
		const asPushReadError = asPushError('The push state could not be read.')
		const asPushSaveError = asPushError('The push state could not be saved.')
		// Only the registration Apple answered for: a phone that registered the token again under another bundle meanwhile keeps it.
		const forgetDevice = SqlSchema.void({
			Request: Device.insert,
			execute: row =>
				sql`DELETE FROM devices WHERE token = ${row.token} AND bundle = ${row.bundle} AND kind = ${row.kind}`
		})
		const takeRecipients = SqlSchema.void({
			Request: ChapterIdentity,
			execute: chapter => sql`
				INSERT INTO ${sql(ChapterDelivery.table)} (series, number, token, done)
				SELECT ${chapter.series}, ${chapter.number}, token, 0 FROM devices WHERE kind = 'alert'
			`
		})
		// A recipient whose device was forgotten since is skipped.
		const listWaiting = SqlSchema.findAll({
			Request: ChapterIdentity,
			Result: Device,
			execute: chapter => sql`
				SELECT devices.* FROM ${sql(ChapterDelivery.table)} JOIN devices USING (token)
				WHERE series = ${chapter.series} AND number = ${chapter.number} AND done = 0 AND kind = 'alert'
			`
		})
		const finishDelivery = SqlSchema.void({
			Request: ChapterDelivery.update,
			execute: row => sql`
				UPDATE ${sql(ChapterDelivery.table)} SET done = ${row.done}
				WHERE series = ${row.series} AND number = ${row.number} AND token = ${row.token}
			`
		})
		return {
			// Every recipient taken when the chapter was saved hears of it at least once: an alert Apple accepted just before its answer could be recorded is sent again, since recording first would lose the announcement to a crash.
			announce: Effect.fn('Push.announce')(function* (chapter: Chapter) {
				// A server without an APNs key can send nothing, so its chapters count as announced and are never sent later.
				if (!apns.enabled) return true
				const identity = keyOf(chapter)

				return Array.every(
					yield* Effect.forEach(
						yield* asPushReadError(listWaiting(identity)),
						Effect.fnUntraced(
							function* (device) {
								// The chapter as the app names it, `Manga · Chapter 245`, then its own name and its pages, `The Lantern Bridge · 21 pages`.
								const pageCount = countOf(chapter.pages.length, 'page', 'pages')
								const plain = `${NEW_CHAPTER} · ${pageCount}`
								const payload = {
									aps: {
										alert: {
											body: String.isEmpty(String.trim(chapter.title))
												? plain
												: `${String.trim(chapter.title)} · ${pageCount}`,
											title: `${SERIES_NAMES[chapter.series]} · ${chapterTitle(chapter.number)}`
										},
										// Chapters of one series stack together; a new chapter is news, not an alarm.
										'interruption-level': 'active',
										sound: 'default',
										'thread-id': identity.series
									},
									body: {number: identity.number, series: identity.series}
								}
								if (Option.isSome(tooLargeAnswer(apnsSize(payload)))) payload.aps.alert.body = plain
								const answer = yield* Option.match(tooLargeAnswer(apnsSize(payload)), {
									onNone: () =>
										apns.sendToDevice(device, 'alert', payload, 10, Option.some(ChapterIdentity.format(chapter))),
									onSome: Effect.succeed
								})
								// A retry for one device must not notify on the others again.
								const finish = Effect.as(
									asPushSaveError(finishDelivery(Struct.assign(identity, {done: true, token: device.token}))),
									true
								)
								return yield* ApnsAnswer.match(answer, {
									Accepted: () => finish,
									ChannelGone: () => finish,
									DeadToken: () => Effect.as(asPushSaveError(forgetDevice(device)), true),
									Refused: () => finish,
									Retry: () => Effect.succeed(false),
									// The payload is at fault, not the device: it stays registered, and the same alert would only be refused again.
									TooLarge: () => finish
								})
							},
							Effect.catch(error => Effect.as(Effect.logWarning('A chapter push failed', error), false))
						),
						{concurrency: 1}
					),
					Function.identity
				)
			}),
			register: Effect.fn('Push.register')(function* (device: typeof Device.insert.Type) {
				yield* asPushSaveError(saveDevice(device))
			}),
			// Run in the transaction that saves the chapter, so a phone registered after it gets no backlog.
			takeRecipients: Effect.fn('Push.takeRecipients')(function* (chapter: ChapterIdentity) {
				yield* asPushSaveError(takeRecipients(chapter))
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
