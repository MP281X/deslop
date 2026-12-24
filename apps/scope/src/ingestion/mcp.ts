import {Effect, Schema} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {AppName, TelemetryError} from '@deslop/runtime/shared/activity'

import {IngestionAnswer, IngestionService} from './contract.ts'
import {Ingestion} from './server.ts'

export const ingestionTools = Toolkit.make(
	Tool.make('check_ingestion', {
		description:
			'Check missing or stale exporters by app, release, run start and last event; each service shows the run with the newest stored span or log time, with its start as the process reported it, and an absent service has no span or log stored: routine successes go after a day, the rest after thirty. Rejections are global because unauthenticated exports cannot be assigned to an app; use list_operations after ingestion resumes.',
		failure: TelemetryError,
		parameters: Schema.Struct({app: Schema.OptionFromOptionalKey(AppName)}),
		success: Schema.Struct({
			...IngestionAnswer.fields,
			services: Schema.Array(
				IngestionService.mapFields(fields => ({
					...fields,
					runStarted: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString)
				}))
			)
		})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
)

export const ingestionToolHandlers = ingestionTools.toLayer(
	Effect.gen(function* () {
		const ingestion = yield* Ingestion
		return ingestionTools.of({check_ingestion: input => ingestion.checkIngestion(input.app)})
	})
)
