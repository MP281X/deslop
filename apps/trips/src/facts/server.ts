import {Context, Effect, Layer, Option, Schema} from 'effect'

import type {SqlError} from 'effect/sql'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {TravelFact} from './contract.ts'
import {migrations} from './migrations.ts'

import {FlightsError} from '#flights/contract.ts'

function asFactsError(message: string) {
	return Effect.mapError((cause: SqlError.SqlError | Schema.SchemaError) =>
		FlightsError.make({cause: Option.some(cause), message})
	)
}

// How the owner travels, written and read by agents only.
export class Facts extends Context.Service<Facts>()('@deslop/trips/facts/server/Facts', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const listAll = SqlSchema.findAll({
			Request: Schema.Void,
			Result: TravelFact,
			execute: () => sql`SELECT * FROM ${sql(TravelFact.table)} ORDER BY topic`
		})
		const upsert = SqlSchema.void({
			Request: TravelFact.insert,
			execute: row => sql`
				INSERT INTO ${sql(TravelFact.table)} ${sql.insert(row)}
				ON CONFLICT (topic) DO UPDATE SET fact = excluded.fact
			`
		})
		const remove = SqlSchema.void({
			Request: TravelFact.fields.topic,
			execute: topic => sql`DELETE FROM ${sql(TravelFact.table)} WHERE topic = ${topic}`
		})

		return {
			forget: Effect.fn('Facts.forget')((topic: string) =>
				remove(topic).pipe(asFactsError('The travel fact was not removed.'))
			),
			list: listAll().pipe(asFactsError('The travel facts could not be read.'), Effect.withSpan('Facts.list')),
			save: Effect.fn('Facts.save')((fact: TravelFact) =>
				upsert(fact).pipe(asFactsError('The travel fact was not saved.'))
			)
		}
	})
}) {
	// The table this service owns, made and changed at start in one transaction.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'facts_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
