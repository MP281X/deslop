import type {Native} from '@effect/ui-native'

import {Array, Function, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {Beside} from './beside.ts'
import type {ColumnLayout} from './beside.ts'
import {symbolOf} from './commands.ts'
import type {ItemMarkOptions} from './mark.ts'
import type {WriteFeedback} from './modifiers.ts'
import type {Leaf} from './pane.ts'
import {chosenAct, encodeItems, encodeJson, inksOf} from './rows.ts'
import {packageView} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'
import type {Theme} from './theme.ts'
import {encodeUndo, undoEvent, undoPressed} from './undo.ts'

import {Control, Profile, checkedActions} from '#src/shared/model.ts'
import type {MenuItem, Press, SignedIn, ToolbarAction, ToolbarOptions} from '#src/shared/model.ts'
import {pickMenu, rangePick} from '#src/shared/range.ts'
import type {PickOptions, RangeOptions} from '#src/shared/range.ts'
import type {State} from '#src/shared/tokens.ts'
import type {UndoOptions} from '#src/shared/undo.ts'

// One item of the sidebar and what it opens.
export type SidebarItemOptions = {
	// How many of something wait there, such as failures.
	readonly count?: number | undefined
	readonly dimmed?: boolean | undefined
	readonly id: string
	// What VoiceOver reads; the title by default.
	readonly label?: string | undefined
	readonly mark: ItemMarkOptions
	readonly title: string
	// A state that needs a look, as a dot in its ink.
	readonly tone?: State | undefined
}

// The account behind the sidebar's button: the screen's `accountSignOut`.
export type AccountOptions = {
	readonly account: Option.Option<SignedIn>
	readonly pending: boolean
	readonly press: Press
}

// Each completed write as one haptic: `count` grows by one per write, `feedback` says how the last one ended.
export type Writes = {readonly count: number; readonly feedback: WriteFeedback}

type SidebarPageEncoded = {
	readonly accent: string
	readonly account: string
	readonly controls: string
	readonly error: string
	readonly healthy: string
	readonly items: string
	readonly pictures: string
	readonly selected: string
	readonly undo: string
	readonly warning: string
	readonly writeCount: number
	readonly writeFeedback: string
}

// A choice of the range or the pick is heard under its own name, apart from the page's other controls.
const page = packageView<SidebarPageEncoded>('SidebarPageView', {
	topAct: (node, payload: unknown, host) => {
		host.fire(node, 'act', payload)
		host.fire(node, 'range', payload)
		host.fire(node, 'pick', payload)
	},
	topLost: (node, payload: unknown, host) => host.fire(node, 'lost', payload),
	topOpen: (node, payload: unknown, host) => host.fire(node, 'open', payload),
	topSignOut: (node, payload: unknown, host) => host.fire(node, 'signOut', payload),
	topUndo: undoPressed,
	topWants: (node, payload: unknown, host) => host.fire(node, 'wants', payload)
})

export type PagePart = typeof PagePart.Type
// The page itself, what stands beside it where there is room for two, and what covers it, such as an alert.
export const PagePart = Schema.Literals(['beside', 'main', 'over'])

const pagePart = packageView<{readonly breadth: number; readonly part: PagePart}>('PagePartView', {})

function choice(item: MenuItem) {
	return {
		checked: Control.isAnyOf(['Choice'])(item) ? item.checked : undefined,
		destructive: Control.isAnyOf(['Command'])(item) && item.destructive,
		disabled: item.disabled,
		id: item.id,
		label: item.label,
		symbol: symbolOf(item)
	}
}

function control(action: ToolbarAction) {
	const shared = {disabled: action.disabled, id: action.id, label: action.label, symbol: symbolOf(action)}
	return Control.isAnyOf(['Menu'])(action)
		? {...shared, items: Array.map(action.items, choice)}
		: {...shared, destructive: Control.isAnyOf(['Command'])(action) && action.destructive}
}

// A pick's menu, its choices under `prefix` so that only its own `choose` hears them.
function pickControl(prefix: string, pick: PickOptions) {
	const menu = pickMenu(pick)
	return {
		...control(menu),
		id: prefix,
		items: Array.map(menu.items, item => ({...choice(item), id: `${prefix}:${item.id}`})),
		label: `${pick.name}: ${menu.label}`
	}
}

function chosenPick(prefix: string) {
	return (payload: unknown) =>
		pipe(
			chosenAct(payload),
			Option.filter(String.startsWith(`${prefix}:`)),
			Option.map(String.replace(`${prefix}:`, ''))
		)
}

// What stands over the items: the span and the filter as menus of their own, then the page's buttons.
function controlsOf(input: {
	readonly controls?: ToolbarOptions | undefined
	readonly pick?: PickOptions | undefined
	readonly range?: RangeOptions | undefined
}) {
	return [
		...Option.toArray(
			Option.map(Option.fromUndefinedOr(input.range), range => ({
				...pickControl('range', rangePick(range)),
				text: range.selected
			}))
		),
		...Option.toArray(
			Option.map(Option.fromUndefinedOr(input.pick), pick => ({
				...pickControl('pick', pick),
				active: pick.selected !== pick.choices[0].id
			}))
		),
		...Array.map(checkedActions(input.controls?.actions ?? []), control)
	]
}

// One page under the Duo's sidebar: the account and the page's controls at its top and every item under them, or along the top on the open Duo in portrait. A tap opens an item through `open`, made with `chooseRow`, and a slide opens each it passes at once, so `open` may come several times in quick succession. Thousands of items cost what the few in view do.
export function sidebarPage<M>(
	h: Native.H<M>,
	ui: SwiftUI,
	options: {
		// The app's muted tint, such as `APP_TINTS.stash.dark`.
		readonly accent: string
		readonly account?: AccountOptions | undefined
		// What stands beside the page on the open Duo in landscape, which `main` is told as `beside`, such as the open item's facts; the page has the whole width everywhere else.
		readonly beside?: ((layout: ColumnLayout) => Leaf<M>) | undefined
		// How wide it stands there, in points; half the page by default.
		readonly breadth?: number | undefined
		// Buttons such as Delete and menus of more, as symbols; VoiceOver reads their words.
		readonly controls?: ToolbarOptions | undefined
		// The items the sidebar moves between, one or none of which draws no list.
		readonly items: readonly SidebarItemOptions[]
		// Hears a picture that would not load, made with `lostPicture`.
		readonly lost?: Press | undefined
		readonly main: (layout: ColumnLayout) => Leaf<M>
		// Hears the item chosen; a page with none has nothing to open.
		readonly open?: Press | undefined
		// Over everything, such as an alert.
		readonly over?: Leaf<M> | undefined
		// What the page narrows to, such as one tag's notes: its symbol takes the tint while anything but the first choice is shown.
		readonly pick?: PickOptions | undefined
		// Drawn as the span shown, such as `24h`.
		readonly range?: RangeOptions | undefined
		readonly selected?: string | undefined
		readonly theme: Theme
		readonly undo?: UndoOptions | undefined
		// Hears the names of the pictures on screen the app has not fetched, made with `wantPictures`.
		readonly wants?: Press | undefined
		readonly writes?: Writes | undefined
	}
) {
	return Beside(h, {
		key: 'sidebar-page',
		view: layout => {
			const inks = inksOf(options.theme, options.accent)
			const feed = encodeItems(options.items)
			const view = page<M>()
				.prop('accent', inks.accent)
				.prop('error', inks.error)
				.prop('healthy', inks.healthy)
				.prop('warning', inks.warning)
				.prop('items', feed.items)
				.prop('pictures', feed.pictures)
				.prop('selected', options.selected ?? '')
				.prop(
					'account',
					pipe(
						Option.fromUndefinedOr(options.account),
						Option.flatMap(account =>
							Option.map(account.account, signedIn => ({
								avatar: Option.getOrUndefined(Option.flatMap(signedIn.profile, Struct.get('avatar'))),
								initial: Option.getOrUndefined(Option.map(signedIn.profile, Profile.initial)),
								name: Option.getOrUndefined(Option.map(signedIn.profile, Struct.get('name'))),
								signingOut: account.pending,
								signsOut: signedIn.signOut
							}))
						),
						Option.match({onNone: Function.constant(''), onSome: encodeJson})
					)
				)
				.prop('controls', encodeJson(controlsOf(options)))
				.prop('undo', encodeUndo(options))
				.prop('writeCount', options.writes?.count ?? 0)
				.prop('writeFeedback', options.writes?.feedback ?? 'success')
				.children(
					pagePart<M>()
						.key('main')
						.prop('part', 'main')
						.children(options.main({beside: layout.rail})),
					Predicate.isNotUndefined(options.beside) &&
						pagePart<M>()
							.key('beside')
							.prop('part', 'beside')
							.prop('breadth', options.breadth ?? 0)
							.children(options.beside({beside: layout.rail})),
					Predicate.isNotUndefined(options.over) &&
						pagePart<M>().key('over').prop('part', 'over').children(options.over)
				)
			const undo = Predicate.isUndefined(options.undo) ? view : options.undo.undo(view, undoEvent(options.undo.attempt))
			const range = Predicate.isUndefined(options.range)
				? undo
				: options.range.choose(undo, 'range', chosenPick('range'))
			const pick = Predicate.isUndefined(options.pick) ? range : options.pick.choose(range, 'pick', chosenPick('pick'))
			const acts = Predicate.isUndefined(options.controls) ? pick : options.controls.choose(pick, 'act', chosenAct)
			const opens = Predicate.isUndefined(options.open) ? acts : options.open(acts, 'open')
			const wants = Predicate.isUndefined(options.wants) ? opens : options.wants(opens, 'wants')
			const heard = Predicate.isUndefined(options.lost) ? wants : options.lost(wants, 'lost')
			return ui
				.Host<M>()
				.key('page')
				.style({flex: 1})
				.children(Predicate.isUndefined(options.account) ? heard : options.account.press(heard, 'signOut'))
		}
	})
}
