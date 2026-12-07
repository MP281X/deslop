import {Html} from 'effect/ui/html'

import {scopeApp} from '#app'

import {WebWorkspace} from '#list/web.ts'
import {SourceBrowser} from '#search/screen.ts'

export const ScopeWebApp = scopeApp({iphone: false})(Html.vocabulary, (h, screen) =>
	SourceBrowser(h, {
		key: 'source',
		props: {app: screen.directorySource, range: screen.range},
		view: filter => WebWorkspace(h, screen, filter)
	})
)
