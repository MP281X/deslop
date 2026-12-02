import {Effect} from 'effect'

import {TelemetryRpcs} from './contract.ts'
import {Telemetry} from './server.ts'

import {Search} from '#search/server.ts'

export const telemetryHandlers = TelemetryRpcs.toLayer(
	Effect.map(Effect.all({search: Search, telemetry: Telemetry}, {concurrency: 1}), services => ({
		'telemetry.diagnostic': input => services.telemetry.watchDiagnostic(input),
		'telemetry.searchLogs': services.search.sourceLogs,
		'telemetry.trace': input => services.telemetry.watchTrace(input.id),
		'telemetry.watch': range => services.telemetry.watch(range)
	}))
)
