import {Html} from 'effect/ui/html'

import {scopeApp} from '#app'

import {WebWorkspace} from '#list/web.ts'
import {SourceBrowser} from '#search/screen.ts'

export const ScopeWebApp = scopeApp(false)(Html.vocabulary, (h, screen) =>
	SourceBrowser(h, {
		key: `source:${screen.directorySource ?? ''}:${screen.range}`,
		props: {app: screen.directorySource, range: screen.range},
		view: filter => WebWorkspace(h, screen, filter)
	})
)
