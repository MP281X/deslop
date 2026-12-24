import {Effect, Schema} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {AppName, TelemetryError} from '@deslop/runtime/shared/activity'

import {IngestionAnswer, IngestionService} from './contract.ts'
import {Ingestion} from './server.ts'

export const ingestionTools = Toolkit.make(
	Tool.make('check_ingestion', {
		description:
			'Which apps report to Scope: of each service the run with the newest stored event, with its release, its start as the process reported it and its last event. A quiet app sends nothing, so an old last event alone is no fault; an absent service has nothing stored. Rejections are counted since Scope started and are global, because an unauthenticated export cannot be assigned to an app.',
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
