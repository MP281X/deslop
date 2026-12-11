import {Array, Function, Option} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {PhoneVocabulary} from '@deslop/components/native/app'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'

import {scopeApp} from '#app'
import type {ScopeScreen} from '#app'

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
		const failed = Array.countBy(metrics, metric => metric.failing)
		const total = `${countFormat.format(metrics.length)} ${metrics.length === 1 ? 'metric' : 'metrics'}`
		return failed > 0 ? `${countFormat.format(failed)} failing · ${total}` : total
	}
	if (Array.isReadonlyArrayEmpty(screen.operations)) return undefined
	const failed = Array.countBy(screen.operations, operation => operation.failed)
	const total = `${countFormat.format(screen.operations.length)} ${screen.operations.length === 1 ? 'operation' : 'operations'}`
	if (failed > 0) return `${countFormat.format(failed)} failed · ${total}`
	return total
}

// Scope's one screen: the operations and the runs over the range beside the one chosen.
export function ScopeIPhoneApp(elements: PhoneVocabulary) {
	return scopeApp()(elements, (h, screen) =>
		SourceBrowser(h, {
			key: 'source',
			props: {app: screen.directorySource, range: screen.range},
			view: filter =>
				NativeTheme(h, scheme => {
					const ui = nativeComponents<never>({hue: hues.scope, scheme})
					return Option.match(shellProblem(h, ui, screen), {
						onNone: () =>
							h.view.style(NATIVE_STYLES[scheme].frame).children(
								splitPane<never>(h, system, {
									detail: Option.match(screen.metric, {
										onNone: () => detail(h, screen, scheme),
										onSome: metric =>
											metricDetail(h, metric, {
												list: Option.fromUndefinedOr(screen.metrics),
												range: screen.range,
												scheme
											})
									}),
									list: {
										content: layout => home(h, screen, scheme, filter, layout),
										// The log search draws its own state in the list, under the field; the operations wait for their chart too, so it never lands above rows already drawn.
										read: {
											logs: READY,
											metrics: screen.metricsRead,
											operations: {...screen.listRead, loading: screen.listRead.loading || screen.activityLoading}
										}[filter.mode],
										subtitle: listSubtitle(screen, filter.mode),
										subtitled: filter.mode !== 'logs',
										title: 'Scope',
										toolbar: toolbarOf(screen)
									},
									retry: screen.retry
								}),
								accountAlert<never>(system, screen.accountSignOut)
							),
						onSome: Function.identity
					})
				})
		})
	)
}
