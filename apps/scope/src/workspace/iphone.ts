import {Native} from '@effect/ui-native'

import {Array, Function, Option} from 'effect'

import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {system} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {countFormat} from '@deslop/runtime/shared/format'

import {scopeApp} from '#app'
import type {ScopeScreen} from '#app'

import {detail} from '#detail/iphone.ts'
import {toolbarOf} from '#directory/screen.ts'
import {home} from '#list/iphone.ts'
import {metricDetail} from '#metrics/iphone.ts'
import {SourceBrowser} from '#search/screen.ts'

function listSubtitle(screen: ScopeScreen, options: {readonly metricsMode: boolean}) {
	if (options.metricsMode) {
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
export const ScopeIPhoneApp = scopeApp()(Native.vocabulary, (h, screen) =>
	SourceBrowser(h, {
		key: 'source',
		props: {app: screen.directorySource, range: screen.range},
		view: filter =>
			NativeTheme(h, scheme => {
				const ui = nativeComponents<never>({hue: hues.scope, scheme, system})
				return Option.match(shellProblem(h, ui, screen, Option.none()), {
					onNone: () =>
						h.view
							.style(NATIVE_STYLES[scheme].frame)
							.children(
								splitPane<never>(h, system, {
									detail: Option.match(screen.metric, {
										onNone: () => detail(h, screen, scheme),
										onSome: metric => metricDetail(h, metric, screen.range, scheme)
									}),
									list: {
										content: () => home(h, screen, scheme, filter),
										read: filter.metrics ? screen.metricsRead : screen.listRead,
										subtitle: listSubtitle(screen, {metricsMode: filter.metrics}),
										title: 'Scope',
										toolbar: toolbarOf(screen)
									},
									retry: screen.retry
								}),
								...Option.toArray(accountNotice(h, ui, screen.accountSignOut.problem)),
								updateBar(h, system)
							),
					onSome: Function.identity
				})
			})
	})
)
