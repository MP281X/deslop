import {Option} from 'effect'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import {SECTIONS} from '#home/shared.ts'
import {article, pictureViewer} from '#notes/iphone.ts'
import {saved} from '#saved/iphone.ts'

// Stash's notes on the system's grouped surfaces, the tag rail over them and the open note beside or over them, Liquid Glass only in the rail at the edge.
export function StashPhone(h: PhoneHost, screen: StashScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.getOrElse(shellProblem(h, ui, screen), () =>
			h.view.style(frame(theme)).children(
				splitPane<never>(h, system, {
					accent: APP_TINTS.stash[theme.scheme],
					// Sign out waits for a pending write.
					account: {...screen.accountSignOut, pending: screen.pending || screen.accountSignOut.pending},
					detail: article(screen, theme),
					list: {
						content: layout => saved(screen, theme, layout),
						notice: screen.saved,
						place: `stash:${screen.accountGeneration}:notes`,
						// Its first read waits in the inset groups its rows land in.
						placeholder: {figure: false, grouped: true},
						read: screen.notesRead,
						subtitle: screen.home.headLine,
						subtitled: true,
						title: SECTIONS[0].label
					},
					// Wide enough for a headline and its age beside the open note.
					listWidth: 360,
					// The picture viewer stands over everything while it is open.
					presentation:
						pictureViewer(screen) ??
						overlay(h, system, {
							sheet: Option.getOrUndefined(
								Option.map(screen.actionProblem, cause =>
									failureAlert({cause, dismiss: screen.dismissProblem, title: ACTION_FAILED})
								)
							)
						}) ??
						accountAlert<never>(system, screen.accountSignOut),
					retry: screen.retry,
					// Stash's one section needs no tab bar: the account stands alone at the bar's top-trailing corner, and the tag rail over the list narrows it.
					sections: {choose: screen.section, items: [], selected: SECTIONS[0].id},
					// The list fills the window only with no note to open, so a note never stands blank beside it.
					single: Option.isNone(screen.article) && !screen.articleMissing,
					undo: Option.getOrUndefined(screen.undo),
					writes: screen.writes
				})
			)
		)
	})
}
