import {Array} from 'effect'

import type {Press} from '@deslop/components/model'

import type {ScopeScreen} from '#app'

export function sourceFilters(screen: ScopeScreen) {
	return Array.map(
		[{active: screen.directorySource === undefined, id: 'all-apps', name: 'All'}, ...screen.apps],
		app => ({...app, press: ((el, event) => screen.pickApp(el, event, app.id)) satisfies Press})
	)
}
