import {Array, Option, pipe} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {countPart} from '@deslop/components/format'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import type {Leaf} from '@deslop/components/native/pane'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'

import type {StashScreen} from '#app'

import {article} from '#notes/iphone.ts'
import {detail} from '#rules/iphone.ts'
import {saved} from '#saved/iphone.ts'

export function StashPhone(h: PhoneHost, screen: StashScreen) {
	return NativeTheme(h, scheme => {
		const ui = nativeComponents<never>(scheme)
		return Option.getOrElse(shellProblem(h, ui, screen), () =>
			h.view.style(NATIVE_STYLES[scheme].frame).children(
				splitPane<never>(h, system, {
					detail: screen.articleOpen ? article(screen) : detail(screen, scheme),
					list: {
						content: layout => saved(h, screen, scheme, layout),
						noun: 'Notes',
						read: screen.notesRead,
						subtitle:
							screen.saved ??
							pipe(
								[
									countPart(screen.home.notes.length, 'note', 'notes'),
									countPart(screen.home.tags.length, 'tag', 'tags')
								],
								Array.filter(part => part !== ''),
								Array.join(' · '),
								Option.liftPredicate(text => text !== ''),
								Option.getOrUndefined
							),
						subtitled: true,
						title: 'Stash',
						toolbar: screen.toolbar
					},
					presentation:
						overlay(h, system, {
							sheet: Option.getOrUndefined(
								Option.map(screen.actionProblem, cause =>
									failureAlert<Leaf<never>>({
										cause,
										dismiss: screen.dismissProblem,
										title: 'Couldn’t Complete the Action'
									})
								)
							)
						}) ?? accountAlert<never>(system, screen.accountSignOut),
					retry: screen.retry,
					writes: screen.writes
				})
			)
		)
	})
}
