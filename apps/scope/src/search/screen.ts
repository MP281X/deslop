import {String} from 'effect'

import {noneFor, noneWithin} from '@deslop/components/format'

export const SEARCH_WORDS = {
	noErrors: (range: string) => noneWithin('errors', range),
	noLogs: (query: string, range: string) =>
		String.isEmpty(query) ? noneWithin('logs', range) : noneFor('logs', query),
	noMetrics: (range: string) => noneWithin('metrics', range)
}
