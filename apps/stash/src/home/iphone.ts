import {Array, Option, pipe} from 'effect'

import {ACTION_FAILED, deleteItem, failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {Beside} from '@deslop/components/native/beside'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert, systemQuestion} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {sidebarPage} from '@deslop/components/native/sidebar'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import {notePage, notesView} from '#notes/iphone.ts'
import {chosenTag, notesList, tagItems} from '#saved/iphone.ts'

// The whole of Stash on the iPhone: the notes and the one being read, and in the Duo's sidebar the account, Delete and the tags.
export function StashPhone(h: PhoneHost, screen: StashScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.getOrElse(shellProblem(h, ui, screen), () =>
			h.view.style(frame(theme)).children(
				Beside(h, {
					key: 'stash',
					view: layout =>
						sidebarPage<never>(h, system, {
							accent: APP_TINTS.stash[theme.scheme],
							// Sign out waits for a pending write.
							account: {...screen.accountSignOut, pending: screen.pending || screen.accountSignOut.pending},
							// Delete stands there while a note is on show.
							controls: {
								actions: pipe(
									screen.article,
									Option.filter(() => screen.canCapture && (layout.beside || screen.articleOpen)),
									Option.map(shown =>
										deleteItem(`delete:${shown.note.id}`, {disabled: Array.contains(screen.waiting, shown.note.id)})
									),
									Option.toArray
								),
								choose: screen.rowChoice
							},
							items: tagItems(screen),
							main: () =>
								notesView(screen, {
									list: Option.liftPredicate(notesList(screen, {beside: layout.beside, theme}), () =>
										Array.isReadonlyArrayNonEmpty([
											...screen.home.listed,
											...screen.home.refused,
											...screen.home.sending
										])
									),
									note: notePage(screen, theme)
								}),
							open: screen.pickTag,
							over: Option.match(screen.question, {
								onNone: () =>
									overlay(h, system, {
										sheet: Option.getOrUndefined(
											Option.map(screen.actionProblem, cause =>
												failureAlert({cause, dismiss: screen.dismissProblem, title: ACTION_FAILED})
											)
										)
									}) ?? accountAlert<never>(system, screen.accountSignOut),
								onSome: question => systemQuestion<never>(system, question)
							}),
							selected: chosenTag(screen),
							theme,
							writes: screen.writes
						})
				})
			)
		)
	})
}
