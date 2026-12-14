import {Array, Function, Option, Predicate, Struct} from 'effect'

import {countFormat, countOf} from '@deslop/components/format'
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

import {Count} from '#activity/contract.ts'
import {rangeOf} from '#activity/iphone.ts'
import {detail} from '#detail/iphone.ts'
import {toolbarOf} from '#directory/screen.ts'
import {home} from '#list/iphone.ts'
import {metricDetail} from '#metrics/iphone.ts'
import {SourceBrowser} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'

function listSubtitle(screen: ScopeScreen, mode: BrowserParts['mode']) {
	if (mode === 'logs') return undefined
	if (mode === 'metrics') {
		const metrics = screen.metrics?.metrics ?? []
		if (Array.isReadonlyArrayEmpty(metrics)) return undefined
		const failed = Array.countBy(metrics, Struct.get('failing'))
		const total = `${countFormat.format(metrics.length)} ${metrics.length === 1 ? 'metric' : 'metrics'}`
		return failed > 0 ? `${countFormat.format(failed)} failing · ${total}` : total
	}
	if (screen.activityUnread || Predicate.isUndefined(screen.activity)) return undefined
	const source = screen.directorySource
	const total = Count.Total.combineAll(
		Array.flatMap(screen.activity.apps, app =>
			Option.isNone(source) || Option.contains(source, app.name) ? app.slots : []
		)
	)
	return `${countOf(total.runs, 'run', 'runs')} · ${countFormat.format(total.failures)} failed`
}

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
										subtitle: listSubtitle(screen, filter.mode),
										subtitled: filter.mode !== 'logs',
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
