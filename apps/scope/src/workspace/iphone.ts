import {Array, Function, Option} from 'effect'

import type {PhoneVocabulary} from '@deslop/components/native/app'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import {sectionsOf, splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {Range} from '@deslop/components/range'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import {scopeApp} from '#app'

import {SECTIONS} from '#activity/shared.ts'
import {detail} from '#detail/iphone.ts'
import {sectionList} from '#list/iphone.ts'

// Scope on the iPhone: the section's rows under its large title, and beside or pushed over them a route's runs, a run or a metric. Beside an Overview with something to look at, the first one stands chosen; with nothing to look at, the Overview fills the window.
export function ScopeIPhoneApp(elements: PhoneVocabulary) {
	return scopeApp(elements, (h, screen) =>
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
								content: layout => sectionList(screen, theme, layout),
								notice: screen.notice ?? screen.disclosures.notice,
								place: screen.section,
								read: screen.overviewRead,
								title: screen.title,
								toolbar: screen.toolbar,
								views: {
									choose: screen.pickRange,
									items: Array.map(Range.literals, id => ({id, label: id})),
									selected: screen.range
								},
								waiting: layout => sectionList(screen, theme, layout)
							},
							listWidth: 360,
							presentation: accountAlert<never>(system, screen.accountSignOut),
							retry: screen.retry,
							sections: sectionsOf(SECTIONS, {choose: screen.chooseSection, selected: screen.section}),
							// With nothing chosen and nothing to look at, the Overview fills the window rather than stand beside an empty detail.
							single: screen.depth === 0 && !screen.defaultReady
						})
					),
				onSome: Function.identity
			})
		})
	)
}
