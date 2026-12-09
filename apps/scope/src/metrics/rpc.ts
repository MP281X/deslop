import {Effect} from 'effect'

import {MetricRpcs} from './contract.ts'
import {Metrics} from './server.ts'

export const metricRpcHandlers = MetricRpcs.toLayer(
	Effect.map(Metrics, metrics => ({
		'metrics.read': query => metrics.metric(query),
		'metrics.watch': range => metrics.metrics(range)
	}))
)
