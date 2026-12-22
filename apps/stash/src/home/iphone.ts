import {Option} from 'effect'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {sidebarPage} from '@deslop/components/native/sidebar'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import {notePage} from '#notes/iphone.ts'
import {noteStops} from '#saved/iphone.ts'

// The whole of Stash on the iPhone: the note on show, and in the Duo's sidebar the account, the tag, Delete and every note as a small picture.
export function StashPhone(h: PhoneHost, screen: StashScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.getOrElse(shellProblem(h, ui, screen), () =>
			h.view.style(frame(theme)).children(
				sidebarPage<never>(h, system, {
					...noteStops(screen),
					accent: APP_TINTS.stash[theme.scheme],
					// Sign out waits for a pending write.
					account: {...screen.accountSignOut, pending: screen.pending || screen.accountSignOut.pending},
					lost: screen.lostPicture,
					main: () => notePage(screen, theme),
					open: screen.chosen,
					over:
						overlay(h, system, {
							sheet: Option.getOrUndefined(
								Option.map(screen.actionProblem, cause =>
									failureAlert({cause, dismiss: screen.dismissProblem, title: ACTION_FAILED})
								)
							)
						}) ?? accountAlert<never>(system, screen.accountSignOut),
					theme,
					undo: Option.getOrUndefined(screen.undo),
					wants: screen.wantPictures,
					writes: screen.writes
				})
			)
		)
	})
}
