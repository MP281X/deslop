import {Array, Function, Option, pipe} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {PhoneVocabulary} from '@deslop/components/native/app'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import {sectionsOf, splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {Range} from '@deslop/components/range'
import {NO_LINE} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import {scopeApp} from '#app'

import {SECTIONS} from '#activity/shared.ts'
import {detail} from '#detail/iphone.ts'
import {sectionList} from '#list/iphone.ts'
import {SourceBrowser} from '#search/screen.ts'

// Scope on the iPhone: the section's rows under its large title, and beside or pushed over them a route's runs, a run or a metric. Beside an Overview with something to look at, the first one stands chosen; with nothing to look at, the Overview fills the window.
export function ScopeIPhoneApp(elements: PhoneVocabulary) {
	return scopeApp(elements, (h, screen) =>
		SourceBrowser(h, {
			key: 'source',
			props: {
				app: screen.section === 'logs' ? screen.openApp : Option.none(),
				draft: Option.none(),
				route: screen.route,
				web: false
			},
			view: filter =>
				NativeTheme(h, theme => {
					const ui = nativeComponents<never>(theme.scheme)
					return Option.match(shellProblem(h, ui, screen), {
						onNone: () =>
							h.view.style(frame(theme)).children(
								splitPane<never>(h, system, {
									accent: APP_TINTS.scope[theme.scheme],
									account: screen.accountSignOut,
									detail: detail(screen, theme),

									list: {
										content: layout => sectionList(screen, theme, filter, layout),
										notice: screen.notice ?? screen.disclosures.notice ?? filter.notice,
										pick: screen.pick,
										place: screen.section,
										read: screen.section === 'overview' ? screen.overviewRead : screen.historyRead,
										title: screen.title,
										toolbar: screen.toolbar,
										views: {
											choose: screen.pickRange,
											items: pipe(
												Range.literals,
												Array.filter(id => id !== '30d' || screen.wide || screen.range === id),
												Array.map(id => ({id, label: id}))
											),
											selected: screen.range
										},
										waiting: layout => sectionList(screen, theme, filter, layout)
									},
									listWidth: 360,
									presentation: accountAlert<never>(system, screen.accountSignOut),
									retry: screen.retry,
									sections: sectionsOf(SECTIONS, {
										choose: screen.chooseSection,
										line: id =>
											id === 'overview' && Array.isReadonlyArrayNonEmpty(screen.look)
												? {figure: Option.some(countFormat.format(screen.look.length)), summary: Option.none()}
												: NO_LINE,
										selected: screen.section
									}),
									// With nothing chosen and nothing to look at, the Overview fills the window rather than stand beside an empty detail.
									single: screen.depth === 0 && !screen.defaultReady
								})
							),
						onSome: Function.identity
					})
				})
		})
	)
}
