import {String} from 'effect'

import {noneFor, noneWithin} from '@deslop/components/format'

export const SEARCH_WORDS = {
	noLogs: (query: string, range: string) => (String.isEmpty(query) ? noneWithin('logs', range) : noneFor('logs', query))
}
