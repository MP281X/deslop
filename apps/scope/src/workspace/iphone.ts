import {Function, Option} from 'effect'

import type {PhoneVocabulary} from '@deslop/components/native/app'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'

import {scopeApp} from '#app'

import {rangeOf} from '#activity/iphone.ts'
import {detail} from '#detail/iphone.ts'
import {toolbarOf} from '#directory/screen.ts'
import {home} from '#list/iphone.ts'
import {metricDetail} from '#metrics/iphone.ts'
import {SourceBrowser} from '#search/screen.ts'

// Scope's one screen: the operations and the runs over the range beside the one chosen.
export function ScopeIPhoneApp(elements: PhoneVocabulary) {
	return scopeApp()(elements, (h, screen) =>
		SourceBrowser(h, {
			key: 'source',
			props: {app: screen.directorySource, draft: Option.none(), range: screen.range, route: screen.route},
			view: filter =>
				NativeTheme(h, theme => {
					const ui = nativeComponents<never>(theme.scheme)
					return Option.match(shellProblem(h, ui, screen), {
						onNone: () =>
							h.view.style(frame(theme.scheme)).children(
								splitPane<never>(h, system, {
									detail: Option.match(screen.metric, {
										onNone: () => detail(h, screen, theme),
										onSome: metric =>
											metricDetail(metric, {
												list: Option.fromUndefinedOr(screen.metrics),
												range: screen.range,
												retry: screen.retry,
												theme
											})
									}),
									list: {
										content: layout => home(h, screen, theme, filter, layout),
										// Log search draws its own read state under the field.
										range: rangeOf(screen),
										read: {logs: READY, metrics: screen.metricsRead, operations: screen.listRead}[filter.mode],
										title: 'Scope',
										toolbar: toolbarOf(screen),
										// The same list while a mode's first read lands, so the search keeps the keyboard and only the rows wait.
										waiting: layout => home(h, screen, theme, filter, layout)
									},
									presentation: accountAlert<never>(system, screen.accountSignOut),
									retry: screen.retry,
									scopedSearch: true
								})
							),
						onSome: Function.identity
					})
				})
		})
	)
}
