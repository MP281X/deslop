import {Array, Boolean, Function, Option} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {ToolbarOptions} from '@deslop/components/model'
import {HomeMark} from '@deslop/components/web/header'
import {ActionPalette, toolbarCommands} from '@deslop/components/web/palette'
import {RosterBar, RosterCentre, RosterChoices, RosterNote, RosterPage, RosterText} from '@deslop/components/web/roster'

import type {AuthScreen} from '#app'

import {marks} from './shared.ts'

import {AuthHome} from '#home/web.ts'
import {peopleCommands} from '#people/screen.ts'
import {DenySheet, Line, PeopleList, PersonDetail} from '#people/web.ts'
import {EndingSheet} from '#sessions/web.ts'

function Logo<M>(h: Html.H<M>) {
	return [h.img.attrs({alt: '', 'data-pixel': '', src: marks.auth}), h.span.children('Auth')]
}

// Auth's mark and name, which open the home again from the people and sessions list, and the actions at the right.
function Bar<M>(h: Html.H<M>, toolbar: ToolbarOptions, options: {back?: View.Input<M>; list?: boolean} = {}) {
	return RosterBar(h, {
		actions: Array.map(toolbar.actions, action => {
			if (action.menu !== undefined) return RosterChoices(h, action.label, action.menu, toolbar.choose)
			return toolbar.choose(
				RosterText(h, {disabled: action.disabled, key: action.id, label: action.label}),
				'click',
				Function.constant(action.id)
			)
		}),
		back: options.back,
		mark: Boolean.match(options.list === true, {
			onFalse: () => h.div.class('design-roster-mark').children(Logo(h)),
			onTrue: () =>
				HomeMark(
					h,
					{choose: toolbar.choose, id: 'requests', label: 'Requests'},
					h.span.class('design-roster-mark').children(Logo(h))
				)
		})
	})
}

export function Workspace<M>(h: Html.H<M>, screen: AuthScreen) {
	if (screen.kind === 'not-found') {
		return RosterCentre(h, RosterBar(h, {actions: [], mark: h.div.class('design-roster-mark').children(Logo(h))}), [
			h.p.key('missing').children('Page not found'),
			screen.back(RosterText(h, {key: 'back', label: 'Back'}), 'click')
		])
	}
	// Where someone who is not in yet starts: sign in, wait for an admin, or read why they were refused.
	if (screen.kind === 'access') {
		return RosterCentre(h, Bar(h, screen.toolbar), [
			screen.state === 'waiting' && h.p.key('waiting').attr('role', 'status').children('Waiting for an admin'),
			screen.state === 'sign-in' &&
				screen.startingSignIn &&
				h.p.key('signing').attr('role', 'status').children('Signing in…'),
			screen.state === 'sign-in' &&
				!screen.startingSignIn &&
				screen
					.signIn(h.button.key('sign-in').class('design-roster-github').attr('type', 'button'), 'click')
					.children(
						h.span.attr('aria-hidden', 'true').style({'--mark': `url("${marks.github}")`}),
						'Continue with GitHub'
					),
			screen.error !== undefined && h.p.key('error').attr('role', 'alert').children(screen.error),
			...Array.map(screen.entries, entry => Line(h, screen.reload, entry))
		])
	}
	if (screen.home.shown) return AuthHome(h, screen)
	// A member's whole screen: their own browser sessions.
	if (screen.kind === 'sessions') {
		return RosterPage(h, {
			bar: Bar(h, screen.toolbar, {list: true}),
			detail: PersonDetail(h, screen, screen.detail, []),
			sheet: EndingSheet(h, screen)
		})
	}
	return RosterPage(h, {
		bar: Bar(h, screen.toolbar, {
			back: Boolean.match(screen.selection.id !== undefined, {
				onFalse: Function.constUndefined,
				onTrue: () => screen.selection.back(RosterText(h, {key: 'back', label: 'Back', narrow: true}), 'click')
			}),
			list: true
		}),
		detail: Option.match(Option.fromUndefinedOr(screen.detail), {
			onNone: () =>
				RosterNote(
					h,
					'detail',
					Boolean.match(screen.loading, {
						onFalse: Function.constant('Select a person'),
						onTrue: Function.constant('Loading…')
					})
				),
			onSome: detail => PersonDetail(h, screen, detail, screen.detailToolbar)
		}),
		list: PeopleList(h, screen),
		open: screen.selection.id !== undefined,
		palette: ActionPalette(h, [
			...toolbarCommands(screen.toolbar, 'screen'),
			...peopleCommands(screen.groups, screen.selection.select)
		]),
		sheet: DenySheet(h, screen) ?? EndingSheet(h, screen)
	})
}
