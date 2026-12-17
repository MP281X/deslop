import {Array, Function, Option, Predicate, Struct} from 'effect'

import {Control} from '@deslop/components/model'
import type {PhoneVocabulary} from '@deslop/components/native/app'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'

import {scopeApp} from '#app'
import type {ScopeScreen} from '#app'

import {detail} from '#detail/iphone.ts'
import {home} from '#list/iphone.ts'
import {metricDetail} from '#metrics/iphone.ts'
import {MODES, SourceBrowser} from '#search/screen.ts'
import type {BrowserMode} from '#search/screen.ts'

// The list's title names its view, Runs, Logs or Metrics, and opens a menu of all three, as Deploy's title switches its pages. Logs and Metrics toggle back to Runs, so Runs from either is that view's toggle; the view already open sends nothing.
function modeTitle(screen: ScopeScreen, current: BrowserMode) {
	const back = `toggle:${current}`
	return {
		title:
			screen.sidebar?.title ??
			Array.findFirst(MODES, mode => mode.id === current).pipe(
				Option.map(Struct.get('label')),
				Option.getOrElse(Function.constant('Scope'))
			),
		titleMenu: {
			choose: screen.toolbar.choose,
			items: Array.map(MODES, mode => {
				const other = mode.id === 'operations' ? back : `toggle:${mode.id}`
				return Control.cases.Choice.make({
					checked: mode.id === current,
					id: mode.id === current ? 'current' : other,
					label: mode.label,
					symbol: Option.some(mode.symbol)
				})
			})
		}
	}
}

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
										content: layout => home(h, screen, theme, filter, layout),
										// Log search draws its own read state under the field.
										notice: screen.notice ?? screen.disclosures.notice ?? filter.notice,
										read: {logs: READY, metrics: screen.metricsRead, operations: screen.hour.read}[filter.mode],
										...modeTitle(screen, filter.mode),
										toolbar: screen.toolbar,
										// The same list while a mode's first read lands, so the search keeps the keyboard and only the rows wait.
										waiting: layout => home(h, screen, theme, filter, layout)
									},
									listWidth: Predicate.isNotUndefined(screen.sidebar) ? 208 : 300,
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
