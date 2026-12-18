import {Function, Option, Predicate} from 'effect'

import type {PhoneVocabulary} from '@deslop/components/native/app'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'

import {scopeApp} from '#app'

import {ALL_APPS} from '#activity/shared.ts'
import {detail, viewBack} from '#detail/iphone.ts'
import {home} from '#list/iphone.ts'
import {metricDetail} from '#metrics/iphone.ts'
import {PLACEHOLDERS, SourceBrowser} from '#search/screen.ts'

// Keep the app sidebar mounted beside the selected history or trace.
export function ScopeIPhoneApp(elements: PhoneVocabulary) {
	return scopeApp(elements, (h, screen) =>
		SourceBrowser(h, {
			key: 'source',
			props: {app: screen.directorySource, draft: Option.none(), range: screen.range, route: screen.route, web: false},
			view: filter =>
				NativeTheme(h, theme => {
					const ui = nativeComponents<never>(theme.scheme)
					return Option.match(shellProblem(h, ui, screen), {
						onNone: () =>
							h.view.style(frame(theme)).children(
								splitPane<never>(h, system, {
									detail: Option.match(screen.metric, {
										onNone: () => detail(screen, theme, filter),
										onSome: metric => ({
											...metricDetail(metric, {
												list: Option.fromUndefinedOr(screen.metrics),
												range: screen.range,
												theme
											}),
											back: viewBack(screen)
										})
									}),
									list: {
										content: layout => home(screen, theme, filter, layout),
										notice: screen.notice ?? screen.disclosures.notice,
										read: screen.hour.read,
										// The home, large over its rows; beside a trace, the app whose operations it lists.
										title: screen.sidebar?.title ?? ALL_APPS,
										toolbar: screen.toolbar,
										// The same list while the hour's first read lands, so the search keeps the keyboard and only the rows wait.
										waiting: layout => home(screen, theme, filter, layout)
									},
									listWidth: Predicate.isNotUndefined(screen.sidebar) ? 208 : 300,
									presentation: accountAlert<never>(system, screen.accountSignOut),
									retry: screen.retry,
									// The bar's search searches the page shown: the operations from the home, an app's log text or metrics in its views.
									search: {input: filter.input, prompt: PLACEHOLDERS[filter.mode], query: filter.value},
									// The home beside the bar's search; an app's runs, logs and metrics are its own views, as on the web.
									tabs: {
										choose: filter.choosePage,
										items: [{id: 'home', label: ALL_APPS, symbol: 'square.grid.2x2'}],
										selected: 'home'
									}
								})
							),
						onSome: Function.identity
					})
				})
		})
	)
}
