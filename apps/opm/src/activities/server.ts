import type {Schema} from 'effect'
import {Array, Context, DateTime, Effect, Function, Layer, Option} from 'effect'

import type {SqlError} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import {countOf} from '@deslop/components/format'
import {Apns} from '@deslop/runtime/server/apns'
import {ApnsAnswer, Device, apnsSize, tooLargeAnswer} from '@deslop/runtime/shared/apns'

import {ChapterIdentity, keyOf} from '#chapters/contract.ts'
import type {Chapter} from '#chapters/contract.ts'
import {ChapterDelivery, PushError} from '#push/contract.ts'
import {makePushRegistration} from '#push/server.ts'
import {schemeOf} from '#push/shared.ts'

const ACTIVITY_SERIES = {manga: 'One Punch Man', webcomic: 'OPM Webcomic'}

function asPushError(message: string) {
	return Effect.mapError((cause: SqlError.SqlError | Schema.SchemaError) =>
		PushError.make({cause: Option.some(cause), message})
	)
}

export class Push extends Context.Service<Push>()('@deslop/opm/activities/server/Push', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const apns = yield* Apns
		const register = yield* makePushRegistration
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
				SELECT ${chapter.series}, ${chapter.number}, token, 0 FROM devices WHERE kind = 'start'
			`
		})
		// A recipient whose device was forgotten since is skipped.
		const listWaiting = SqlSchema.findAll({
			Request: ChapterIdentity,
			Result: Device,
			execute: chapter => sql`
				SELECT devices.* FROM ${sql(ChapterDelivery.table)} JOIN devices USING (token)
				WHERE series = ${chapter.series} AND number = ${chapter.number} AND done = 0 AND kind = 'start'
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
			// Every recipient taken when the chapter was saved hears of it at least once: a start Apple accepted just before its answer could be recorded is sent again, since recording first would lose the announcement to a crash.
			announce: Effect.fn('Push.announce')(function* (chapter: Chapter) {
				// A server without an APNs key can send nothing, so its chapters count as announced and are never sent later.
				if (!apns.enabled) return true
				const identity = {number: chapter.number, series: chapter.series}
				const timestamp = DateTime.toEpochSeconds(yield* DateTime.now)

				return Array.every(
					yield* Effect.forEach(
						yield* asPushReadError(listWaiting(identity)),
						Effect.fnUntraced(
							function* (device) {
								const name = ACTIVITY_SERIES[chapter.series]
								const pageCount = `${countOf(chapter.pages.length, 'page', 'pages')}, out now`
								const url = `${schemeOf(device.bundle)}://chapter/${chapter.series}/${chapter.number}`
								const cover = chapter.pages[0]
								const payload = {
									aps: {
										alert: {
											body: chapter.title === '' ? pageCount : chapter.title,
											sound: 'default',
											title: `${name} · Chapter ${chapter.number}`
										},
										// The chapter's first page is its cover, which the phone saves for the activity, as an activity cannot reach the network.
										attributes: cover === undefined ? {url} : {cover, url},
										'attributes-type': 'ChapterActivityAttributes',
										'content-state': {name, number: `${chapter.number}`, pages: chapter.pages.length},
										event: 'start',
										// The newest announcement takes the Dynamic Island from an older one still showing.
										'relevance-score': timestamp,
										timestamp
									}
								}
								if (Option.isSome(tooLargeAnswer(apnsSize(payload)))) payload.aps.alert.body = pageCount
								if (Option.isSome(tooLargeAnswer(apnsSize(payload)))) payload.aps.attributes = {url}

								const answer = yield* Option.match(tooLargeAnswer(apnsSize(payload)), {
									onNone: () => apns.sendToDevice(device, 'liveactivity', payload, 10, Option.some(keyOf(chapter))),
									onSome: Effect.succeed
								})
								// A retry for one device must not start the same activity on the others again.
								const finish = Effect.as(
									asPushSaveError(finishDelivery({...identity, done: true, token: device.token})),
									true
								)
								return yield* ApnsAnswer.match(answer, {
									Accepted: () => finish,
									ChannelGone: () => finish,
									DeadToken: () => Effect.as(asPushSaveError(forgetDevice(device)), true),
									Refused: () => finish,
									Retry: () => Effect.succeed(false),
									// The payload is at fault, not the device: it stays registered, and the same activity would only be refused again.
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
			register,
			// Run in the transaction that saves the chapter, so a phone registered after it gets no backlog.
			takeRecipients: Effect.fn('Push.takeRecipients')(function* (chapter: ChapterIdentity) {
				yield* asPushSaveError(takeRecipients(chapter))
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
