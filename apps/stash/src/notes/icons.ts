import {Context, DateTime, Effect, Layer, Option, Schema, Stream, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {NotesError} from './contract.ts'
import {asNotesError} from './writes.ts'

import {Media} from '#media/server.ts'
import {Sources} from '#sources/server.ts'

// A site's icon, or none where it could not be had.
class Kept extends Schema.Class<Kept, {readonly brand: unique symbol}>('stash/Kept')({
	checkedAt: Schema.DateTimeUtcFromMillis,
	hash: Schema.OptionFromNullOr(Schema.String),
	icon: Schema.OptionFromNullOr(Schema.Uint8Array),
	site: Schema.String
}) {}

// The icons of the sites notes are from, each fetched from the site itself, once for all its notes and again every month; one that cannot be had is asked for again the next day. The latest one stays until the site gives another.
export class SiteIcons extends Context.Service<SiteIcons>()('@deslop/stash/notes/icons/SiteIcons', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const sources = yield* Sources
		const media = yield* Media
		const digest = yield* Digest.Digest
		const reactivity = yield* Reactivity.Reactivity

		const due = SqlSchema.findAll({
			Request: Schema.Struct({day: Schema.DateTimeUtcFromMillis, month: Schema.DateTimeUtcFromMillis}),
			Result: Schema.Struct({site: Schema.String}),
			execute: past => sql`SELECT DISTINCT site FROM saved_notes WHERE site IS NOT NULL AND site NOT IN (
				SELECT site FROM site_icons WHERE checkedAt > CASE WHEN hash IS NULL THEN ${past.day} ELSE ${past.month} END
			)`
		})
		const keep = SqlSchema.void({
			Request: Kept,
			execute: row => sql`INSERT INTO site_icons ${sql.insert(row)} ON CONFLICT (site) DO UPDATE SET
				checkedAt = excluded.checkedAt, hash = coalesce(excluded.hash, hash), icon = coalesce(excluded.icon, icon)`
		})
		const kept = SqlSchema.findOneOption({
			Request: Schema.String,
			Result: Schema.Struct({hash: Schema.String, icon: Schema.Uint8Array}),
			execute: site => sql`SELECT hash, icon FROM site_icons WHERE site = ${site} AND hash IS NOT NULL`
		})
		// Every open list hears of the notes that show a new icon. One being read is left out: its read would start over, and its end tells the lists.
		const store = Effect.fnUntraced(function* (row: Kept) {
			const before = Option.map(yield* kept(row.site), Struct.get('hash'))
			yield* keep(row)
			if (Option.isNone(row.hash) || Option.contains(before, row.hash.value)) return
			yield* sql`UPDATE note_changes SET version = (SELECT max(version) + 1 FROM note_changes)
				WHERE id IN (SELECT id FROM notes WHERE site = ${row.site} AND status <> 'organizing')`
		}, sql.withTransaction)
		const refresh = Effect.fnUntraced(function* (site: string) {
			const icon = yield* sources.icon(site, media.icon).pipe(
				Effect.tapError(error => Effect.logInfo('A site’s icon could not be had', {error, site})),
				Effect.option
			)
			const hash = yield* Effect.transposeOption(Option.map(icon, bytes => digest.digestHex(Digest.sha256, bytes)))
			yield* store(Kept.make({checkedAt: yield* DateTime.now, hash, icon, site}))
			yield* reactivity.invalidate(['notes'])
		})
		const pass = Effect.gen(function* () {
			const now = yield* DateTime.now
			for (const row of yield* due({
				day: DateTime.subtract(now, {days: 1}),
				month: DateTime.subtract(now, {days: 30})
			})) {
				yield* Effect.catch(refresh(row.site), error => Effect.logWarning('A site’s icon could not be kept', error))
			}
		})
		yield* Stream.merge(Stream.tick('1 hour'), sql.reactive(['notes'], Effect.void)).pipe(
			Stream.debounce('1 second'),
			Stream.runForEach(() =>
				pass.pipe(
					Effect.withSpan('SiteIcons.pass', {root: true}),
					Effect.catch(error => Effect.logWarning('The sites without an icon could not be listed', error))
				)
			),
			Effect.forkScoped
		)

		return {
			// A site's icon as a small PNG, by the content its address names: a newer one is never kept under an older name.
			read: Effect.fn('SiteIcons.read')(function* (site: string, hash: string) {
				return yield* pipe(
					yield* asNotesError(kept(site)),
					Option.filter(found => found.hash === hash),
					Option.map(Struct.get('icon')),
					Effect.fromOption,
					Effect.mapError(() => NotesError.make({message: 'No such icon.', reason: Option.none()}))
				)
			})
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Digest.layerWebCrypto)
}
