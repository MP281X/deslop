import {Array, Option, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {SIGN_OUT, failureAlert} from '@deslop/components/components'
import {noneWithin, noneYetOf} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {Answer} from '@deslop/components/web/answer'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {Button, SegmentButton, Segmented} from '@deslop/components/web/controls'
import {Empty, UndoToast} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'
import {Cell, Table, TableGroup, TableRow} from '@deslop/components/web/table'

import {BROWSERS} from './screen.ts'
import type {GatewayScreen} from './screen.ts'

import {isSaved} from '#ai-proxy/contract.ts'
import {replaceDialog} from '#ai-proxy/web.ts'
import {SpendRange} from '#usage/contract.ts'
import {spendBars, spendFlow, spendLead} from '#usage/web.ts'

const BROWSER = {label: 'Browser', width: 'minmax(0, 1fr)'}
const ACTIVE = {end: true, label: 'Active', optional: true, width: 'max-content'}
const SIGNED_OUT = {end: true, label: SIGN_OUT.label, width: 'max-content'}

// The shared drawing the shell's problem is made of.
const ui = webComponents<never>()

export function Workspace(h: WebHost, screen: GatewayScreen): View.Content<never> {
	// Nothing read and nothing kept, such as offline on a first visit: why, and Retry, in place of a page without a figure.
	const read = pipe(
		screen.home.stale,
		Option.filter(
			() =>
				Option.isNone(screen.usage) &&
				!screen.keys.writable &&
				!Array.some(screen.keys.rows, isSaved) &&
				Array.isReadonlyArrayEmpty(screen.browsers)
		),
		Option.match({onNone: () => screen.home.read, onSome: cause => PaneRead.Failed({cause, noun: 'Gateway'})})
	)
	return Option.getOrElse(shellProblem(h, ui, screen), () =>
		Screen(h).children(
			Shell(h, {
				account: {...screen.accountSignOut, signIn: screen.authenticate},
				app: 'gateway',
				back: Option.none(),
				beside: true,
				// What was spent: the total, over time, then from app to model to key.
				detail: {
					content: () =>
						Answer(h).children(
							spendLead(h, screen.usage, {
								note: Option.exists(screen.usage, Struct.get('empty')) ? noneWithin('AI calls', screen.range) : ''
							}),
							...pipe(
								screen.usage,
								Option.filter(usage => !usage.empty),
								Option.map(usage => spendBars(h, usage, {pending: screen.pending, range: screen.range})),
								Option.toArray
							),
							spendFlow(h, screen)
						),
					read,
					title: 'AI spend'
				},
				detailKey: Option.none(),
				list: {
					content: () =>
						Array.isReadonlyArrayEmpty(screen.browsers)
							? Empty(h, {title: noneYetOf('browsers')})
							: Table(h, {
									columns: [BROWSER, ACTIVE, SIGNED_OUT],
									groups: [
										TableGroup(h, {
											key: 'browsers',
											rows: Array.map(screen.browsers, browser =>
												TableRow(h, {key: browser.id, lines: 1}).children(
													Cell(h, BROWSER, {name: true}).attr('aria-label', browser.label).children(browser.title),
													Cell(h, ACTIVE).children(browser.value),
													Cell(h, SIGNED_OUT).children(
														...Array.map(Option.toArray(browser.signOut), act =>
															screen
																.revoke(Button(h, {disabled: !act.ready, variant: 'ghost'}), 'click', browser.id)
																.attr('aria-label', `${SIGN_OUT.label} ${browser.label}`)
																.children(SIGN_OUT.label)
														)
													)
												)
											),
											title: BROWSERS
										})
									],
									headless: true,
									key: 'browsers'
								}),
					controls: Segmented(h, 'Range').children(
						Array.map(SpendRange.literals, range =>
							screen.pickSpan(SegmentButton(h, {current: screen.picked === range, label: range}), 'click', range)
						)
					),
					read,
					title: BROWSERS
				},
				listAtEnd: true,
				name: 'Gateway',
				notice: Option.getOrUndefined(screen.home.stale),
				retry: screen.retry
			}),
			replaceDialog(h, screen),
			// What was just revoked first, since only its Undo runs out; then a failed write, whose row is already back, then a sign-out the server did not confirm. A failed read is the pane's notice.
			...pipe(
				Option.map(screen.undo, offer => UndoToast(h, offer)),
				Option.orElse(() =>
					Option.map(screen.failure, found =>
						failureToast(h, failureAlert({cause: found.text, dismiss: screen.failureDismiss, title: found.title}))
					)
				),
				Option.orElse(() => accountNotice(h, screen.accountSignOut)),
				Option.toArray
			)
		)
	)
}
