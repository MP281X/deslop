import {Array, Function, Option, Predicate} from 'effect'

import type {PhoneVocabulary} from '@deslop/components/native/app'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'

import {scopeApp} from '#app'

import {detail} from '#detail/iphone.ts'
import {home} from '#list/iphone.ts'
import {metricDetail} from '#metrics/iphone.ts'
import {MODE_LABELS, MODES, PLACEHOLDERS, SourceBrowser} from '#search/screen.ts'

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
							h.view.style(frame(theme.scheme)).children(
								splitPane<never>(h, system, {
									detail: Option.match(screen.metric, {
										onNone: () => detail(screen, theme),
										onSome: metric =>
											metricDetail(metric, {list: Option.fromUndefinedOr(screen.metrics), range: screen.range, theme})
									}),
									list: {
										content: layout => home(screen, theme, filter, layout),
										// Log search draws its own read state under the field.
										notice: screen.notice ?? screen.disclosures.notice ?? filter.notice,
										read: {logs: READY, metrics: screen.metricsRead, operations: screen.hour.read}[filter.mode],
										// The page shown, large over its rows; beside a trace, the app whose operations it lists.
										title: screen.sidebar?.title ?? MODE_LABELS[filter.mode],
										toolbar: screen.toolbar,
										// The same list while a mode's first read lands, so the search keeps the keyboard and only the rows wait.
										waiting: layout => home(screen, theme, filter, layout)
									},
									listWidth: Predicate.isNotUndefined(screen.sidebar) ? 208 : 300,
									presentation: accountAlert<never>(system, screen.accountSignOut),
									retry: screen.retry,
									// The bar's search searches the page shown: the operations, the log text or the metrics.
									search: {input: filter.input, prompt: PLACEHOLDERS[filter.mode], query: filter.value},
									// Runs, Logs and Metrics as the tab bar under the list, folded or open.
									tabs: {
										choose: filter.choosePage,
										items: Array.map(MODES, mode => ({id: mode.id, label: mode.label, symbol: mode.symbol})),
										selected: filter.mode
									}
								})
							),
						onSome: Function.identity
					})
				})
		})
	)
}
