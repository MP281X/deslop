import {Clock, Context, Effect, Layer, Schema} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import type {BatteryExport} from '@deslop/runtime/shared/battery'

import {BatteryDay} from './contract.ts'
import {KEPT_DAYS, dayOf, dayAt} from './days.ts'

import {Telemetry, asTelemetryError} from '#telemetry/server.ts'

// What the iPhone apps cost the battery, by the day each report covers, whenever it arrives.
export class Battery extends Context.Service<Battery>()('@deslop/scope/battery/server/Battery', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const telemetry = yield* Telemetry
		const table = sql(BatteryDay.table)
		const listDays = SqlSchema.findAll({
			Request: Schema.Int,
			Result: BatteryDay,
			execute: from => sql`SELECT * FROM ${table} WHERE day > ${from} ORDER BY day`
		})
		const store = Effect.fnUntraced(function* (sent: BatteryExport) {
			for (const report of sent.reports) {
				const day = yield* Schema.encodeEffect(BatteryDay)(
					BatteryDay.make({
						app: sent.app,
						background: report.background,
						day: dayOf(report),
						graphics: report.graphics,
						processor: report.processor
					})
				)
				// iOS may tell a day in parts, so what one leaves out stays as another said it.
				yield* sql`INSERT INTO ${table} ${sql.insert(day)} ON CONFLICT (app, day) DO UPDATE SET
					processor = coalesce(excluded.processor, processor), graphics = coalesce(excluded.graphics, graphics),
					background = coalesce(excluded.background, background)`
			}
			yield* sql`DELETE FROM ${table} WHERE day <= ${dayAt(yield* Clock.currentTimeMillis) - KEPT_DAYS}`
		}, sql.withTransaction)
		return {
			days: Effect.flatMap(Clock.currentTimeMillis, now => listDays(dayAt(now) - KEPT_DAYS)),
			save: Effect.fn('Battery.save')(function* (sent: BatteryExport) {
				yield* Effect.annotateCurrentSpan({app: sent.app, reports: sent.reports.length})
				yield* store(sent)
				yield* telemetry.tell
			}, asTelemetryError)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
