import {Array, Context, DateTime, Effect, Layer, Option, Schema, Stream, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'

import {SiteIcon} from './contract.ts'
import {asNotesError} from './writes.ts'

import {Media} from '#media/server.ts'
import {Sources} from '#sources/server.ts'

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
			execute: past => sql`SELECT DISTINCT site FROM notes WHERE site IS NOT NULL AND site NOT IN (
				SELECT site FROM ${sql(SiteIcon.table)} WHERE checkedAt > CASE WHEN hash IS NULL THEN ${past.day} ELSE ${past.month} END
			)`
		})
		const keep = SqlSchema.void({
			Request: SiteIcon,
			execute: row => sql`INSERT INTO ${sql(SiteIcon.table)} ${sql.insert(row)} ON CONFLICT (site) DO UPDATE SET
				checkedAt = excluded.checkedAt, hash = coalesce(excluded.hash, hash), icon = coalesce(excluded.icon, icon)`
		})
		const kept = SqlSchema.findOneOption({
			Request: Schema.String,
			Result: Schema.Struct({hash: Schema.String, icon: Schema.Uint8Array}),
			execute: site => sql`SELECT hash, icon FROM ${sql(SiteIcon.table)} WHERE site = ${site} AND hash IS NOT NULL`
		})
		const refresh = Effect.fnUntraced(function* (site: string) {
			const icon = yield* sources.icon(site, media.icon).pipe(
				Effect.tapError(error => Effect.logInfo('A site’s icon could not be had', {error, site})),
				Effect.option
			)
			const hash = yield* Effect.transposeOption(Option.map(icon, bytes => digest.digestHex(Digest.sha256, bytes)))
			yield* keep(SiteIcon.make({checkedAt: yield* DateTime.now, hash, icon, site}))
			// Only an icon changes the list.
			if (Option.isSome(icon)) yield* reactivity.invalidate(['notes'])
		})
		const pass = Effect.gen(function* () {
			const now = yield* DateTime.now
			const sites = yield* due({day: DateTime.subtract(now, {days: 1}), month: DateTime.subtract(now, {days: 30})})
			yield* Effect.forEach(
				sites,
				row => Effect.ignore(refresh(row.site), {log: 'Warn', message: 'A site’s icon could not be kept'}),
				{concurrency: 6, discard: true}
			)
			return Array.isReadonlyArrayNonEmpty(sites)
		})
		yield* everySoOften(
			'SiteIcons.pass',
			{
				every: '1 hour',
				failed: 'The sites without an icon could not be listed',
				when: Stream.debounce(reactivity.stream(['notes'], Effect.void), '1 second')
			},
			pass
		)

		return {
			// A site's icon as a small PNG, by the content its address names, or none: a newer one is never kept under an older name.
			read: Effect.fn('SiteIcons.read')(function* (site: string, hash: string) {
				return pipe(
					yield* asNotesError(kept(site)),
					Option.filter(found => found.hash === hash),
					Option.map(Struct.get('icon'))
				)
			})
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Digest.layerWebCrypto)
}
