import {Array, Function, Option, Predicate, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {SIGN_OUT, failureAlert} from '@deslop/components/components'
import {figureText, noneWithin} from '@deslop/components/format'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert, systemQuestion} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {rowList, rowsOf} from '@deslop/components/native/rows'
import {sidebarPage} from '@deslop/components/native/sidebar'
import {loadingView, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {frame} from '@deslop/components/native/theme'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, paneProblem} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import {BROWSERS} from './screen.ts'
import type {Browser, GatewayScreen} from './screen.ts'

import {replaceSheet} from '#ai-proxy/iphone.ts'
import {SpendRange} from '#usage/contract.ts'
import {spend} from '#usage/iphone.ts'

// How wide the browsers stand beside the spend, so its flow keeps the rest.
const BROWSERS_WIDTH = 340

const browserRow = rowsOf((browser: Browser) => ({
	acts: Array.map(Option.toArray(browser.signOut), act => ({
		destructive: true,
		disabled: !act.ready,
		id: act.id,
		label: SIGN_OUT.label,
		place: 'swipe',
		symbol: SIGN_OUT.symbol
	})),
	id: browser.id,
	label: browser.label,
	mark: {kind: 'symbol', symbol: browser.symbol},
	still: true,
	title: browser.title,
	value: browser.value
}))

function browsers(screen: GatewayScreen) {
	return {id: 'browsers', rows: Array.map(screen.browsers, browser => browserRow(browser, undefined)), title: BROWSERS}
}

// The spend, then the browsers signed in. Open wide, those stand beside it instead.
function main(screen: GatewayScreen, theme: Theme) {
	if (PaneRead.is('Loading')(screen.home.read)) return loadingView<never>(system)
	const problem = Option.getOrUndefined(paneProblem(screen.home.read))
	if (Predicate.isNotUndefined(problem)) {
		return unavailable<never>(system, {
			cause: problem.cause,
			retry: screen.retry,
			symbol: STATE_SYMBOLS.failed,
			title: problem.title
		})
	}
	return rowList<never>({
		accent: APP_TINTS.gateway[theme.scheme],
		choose: screen.rowChoice,
		key: 'spend',
		lead: {
			line: Option.getOrUndefined(
				Option.orElse(screen.home.stale, () =>
					pipe(
						screen.usage,
						Option.filter(Struct.get('empty')),
						Option.map(() => noneWithin('AI calls', screen.range))
					)
				)
			),
			lineTone: Option.isSome(screen.home.stale) ? 'warning' : undefined,
			title: Option.match(screen.usage, {
				onNone: Function.constant('—'),
				onSome: usage => figureText(usage.total.spend)
			})
		},
		open: screen.openNothing,
		refresh: screen.retry,
		sections: [
			{content: spend(screen, theme), id: 'spend'},
			{...browsers(screen), shown: 'narrow'}
		],
		theme
	})
}

// Over the page: the key being replaced, else what is asked before it goes, else why the last write failed, else a sign-out the server did not confirm.
function over(h: PhoneHost, screen: GatewayScreen, theme: Theme) {
	const replacing = Option.getOrUndefined(screen.keys.replacing)
	if (Predicate.isNotUndefined(replacing)) {
		return overlay(h, system, {sheet: replaceSheet(h, screen, theme, replacing)})
	}
	const question = Option.getOrUndefined(screen.question)
	if (Predicate.isNotUndefined(question)) return systemQuestion<never>(system, question)
	const failed = Option.getOrUndefined(screen.failure)
	if (Predicate.isNotUndefined(failed)) {
		// Another failure is another alert: the system never opens one it has closed again, nor redraws one that is open.
		return overlay(h, system, {
			sheet: failureAlert({cause: failed.text, dismiss: screen.failureDismiss, title: failed.title})
		})?.key(`failed:${failed.count}`)
	}
	return accountAlert<never>(system, screen.accountSignOut)
}

export function Workspace(h: PhoneHost, screen: GatewayScreen, theme: Theme): View.Content<never> {
	return Option.getOrElse(shellProblem(h, nativeComponents<never>(theme.scheme), screen), () =>
		h.view.style(frame(theme)).children(
			sidebarPage<never>(h, system, {
				accent: APP_TINTS.gateway[theme.scheme],
				account: screen.accountSignOut,
				// On the open Duo in landscape.
				beside: () =>
					rowList<never>({
						accent: APP_TINTS.gateway[theme.scheme],
						choose: screen.rowChoice,
						key: 'browsers',
						open: screen.openNothing,
						sections: [browsers(screen)],
						theme
					}),
				breadth: BROWSERS_WIDTH,
				items: [],
				main: () => main(screen, theme),
				open: screen.openNothing,
				over: over(h, screen, theme),
				range: {choose: screen.pickRange, ranges: SpendRange.literals, selected: screen.picked},
				theme,
				writes: screen.writes
			})
		)
	)
}
