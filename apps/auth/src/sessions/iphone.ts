import type {Native} from '@effect/ui-native'

import {Boolean, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {destructiveConfirmation} from '@deslop/components/components'
import type {Components} from '@deslop/components/components'
import type {PaneLeaf} from '@deslop/components/model'
import {nativeComponents} from '@deslop/components/native/components'
import {systemRow} from '@deslop/components/native/expo-ui'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {NO_SEPARATOR} from '@deslop/components/native/row-action'
import {Row} from '@deslop/components/native/swipe'
import {LogoTile} from '@deslop/components/native/tile'
import {hues, palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import {sessionDescription} from './screen.ts'
import type {SessionLabel} from './screen.ts'
import {browserMarks} from './shared.ts'

import type {ListedScreen} from '#identity/screen.ts'
import type {AuthRow} from '#people/screen.ts'

export type PhoneHost = Native.H<never>
export type PhoneLeaf = PaneLeaf<Native.NoTextInput<never>>
export type PhoneUi = Components<PhoneHost, PhoneLeaf, View.Content<never>>
// `ui` draws what a detail holds, each row its own list for the system's swipe; `list` draws the rows and sections of the list itself.
export type Drawing = {
	readonly h: PhoneHost
	readonly list: PhoneUi
	readonly scheme: Scheme
	readonly system: ExpoUi
	readonly ui: PhoneUi
}

// Auth's iPhone drawing, on the shared rows and messages; its list's rows and sections are the system's own.
export function drawingOf(h: PhoneHost, scheme: Scheme, system: ExpoUi): Drawing {
	const ui = nativeComponents<never>({hue: hues.auth, scheme, system})
	const accent = palettes[scheme].accent.auth
	return {
		h,
		list: {
			...ui,
			empty: (_host, options) => {
				const empty = Option.match(Option.fromUndefinedOr(options.title), {
					onNone: () => system.Unavailable<never>().prop('title', options.line),
					onSome: title => system.Unavailable<never>().prop('title', title).prop('description', options.line)
				}).prop('systemImage', 'tray')
				if (options.press === undefined) return empty.prop('modifiers', [NO_SEPARATOR])
				return options.press(
					empty.prop('modifiers', [NO_SEPARATOR, {$type: 'contentShape', shape: 'rectangle'}, {$type: 'onTapGesture'}]),
					'globalEvent'
				)
			},
			notice: (_host, text, retry) =>
				system
					.Unavailable<never>()
					.prop('title', text)
					.prop('systemImage', 'exclamationmark.circle')
					.children(
						retry !== undefined &&
							system
								.Slot<never>()
								.prop('name', 'actions')
								.children(retry(system.Button<never>().prop('label', 'Retry'), 'buttonPress'))
					),
			row: (host, entry) =>
				systemRow(
					host,
					system,
					Row(host, entry, accent, scheme, 'list'),
					entry,
					true,
					'trailing',
					undefined,
					entry.actions?.label
				).key(entry.item.id),
			section: (_host, title, content) => system.Section<never>().prop('title', title).children(content),
			view: (_host, section, children) =>
				system
					.Slot<never>()
					.key(section.key ?? 'section')
					.prop('name', 'content')
					.children(...children)
		},
		scheme,
		system,
		ui
	}
}

// A session's logo on the neutral tile: the browser's own where it has one, else the kind of device it runs on.
export function SessionTile(
	system: ExpoUi,
	scheme: Scheme,
	session: {readonly browser: string; readonly device: string},
	tint = palettes[scheme].secondary
) {
	return LogoTile<never>(system, {
		scheme,
		tint,
		...pipe(
			session.browser,
			Option.liftPredicate(name => name === 'Chrome' || name === 'Safari'),
			Option.match({
				onNone: () => ({
					symbol: Boolean.match(
						session.device === 'iPhone' || session.device === 'iPad' || session.device === 'Android',
						{onFalse: Function.constant('desktopcomputer'), onTrue: Function.constant('iphone')}
					)
				}),
				onSome: name => ({source: browserMarks[name]})
			})
		)
	})
}

// A session leads with its browser and device; swiping it or holding it offers to end it, and the one under way shows progress until it is gone.
export function SessionRow(drawing: Drawing, ui: PhoneUi, screen: ListedScreen, row: AuthRow, session: SessionLabel) {
	const current = row.current === true
	const id = `end:${row.item.id}`
	return ui.row(drawing.h, {
		actions: Boolean.match(current || row.pending === true, {
			onFalse: () => ({
				choose: screen.chooseSession,
				items: [{destructive: true, id, label: 'End session', symbol: 'xmark'}],
				label: sessionDescription(session, current),
				swipe: id
			}),
			onTrue: Function.constUndefined
		}),
		active: false,
		cover: SessionTile(
			drawing.system,
			drawing.scheme,
			session,
			Boolean.match(current, {
				onFalse: () => palettes[drawing.scheme].secondary,
				onTrue: () => palettes[drawing.scheme].accent.auth
			})
		),
		item: row.item,
		...(row.pending === true && {trailing: drawing.system.Progress<never>()})
	})
}

// The question before a browser session ends, as the system's own alert.
export function EndingSheet(drawing: Drawing, screen: ListedScreen) {
	const asked = screen.ending
	if (asked === undefined) return undefined
	return destructiveConfirmation<PhoneHost, PhoneLeaf>(drawing.h, drawing.ui, {
		action: 'End session',
		confirm: (el, event) => screen.endSession(el, event, asked.id),
		dismiss: screen.endingCancel,
		label: 'End session?',
		message: asked.description,
		open: true,
		pending: false,
		pendingLabel: 'Ending…'
	})
}
