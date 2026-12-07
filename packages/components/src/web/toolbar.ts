import {Array, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {ControlButton, Menu, Segmented} from './controls.ts'
import {actionLabel} from './status.ts'
import {FONT, ICON_SIZE, Icon, webStyle} from './style.ts'

import {paneChildren} from '#src/shared/model.ts'
import type {
	SheetOptions,
	SymbolName,
	ToolbarActionOptions,
	ToolbarMenuItemOptions,
	ToolbarOptions
} from '#src/shared/model.ts'
import {colors, workbenchStyles} from '#src/shared/styles.ts'

function toolbarRange(action: ToolbarActionOptions) {
	if (action.symbol === 'clock' && (action.id === 'range' || action.id === 'ranges')) return action.menu
	return undefined
}

// An action reads as its glyph where it has one to show, as More where it opens the overflow menu, else as its label.
function actionContent<M>(h: Html.H<M>, action: ToolbarActionOptions, symbol: Option.Option<SymbolName>) {
	return Option.match(symbol, {
		onNone: () => (action.menu !== undefined && action.symbol === 'ellipsis' ? 'More' : actionLabel(action.label)),
		onSome: name => Icon(h, name, ICON_SIZE)
	})
}

// A narrow header keeps its first action and folds the rest into one More menu, as the system toolbar does; an existing More gives up its items to it.
function narrowOverflow(actions: readonly ToolbarActionOptions[]) {
	const kept = Option.getOrUndefined(
		Array.findFirst(actions, action => !(action.menu !== undefined && action.symbol === 'ellipsis'))
	)
	const folded =
		actions.length < 3 ? Array.empty<ToolbarActionOptions>() : Array.filter(actions, action => action !== kept)
	return {
		folded,
		id: encodeURIComponent(
			pipe(
				folded,
				Array.map(action => action.id),
				Array.join('-')
			)
		),
		items: Array.flatMap(folded, action =>
			Array.map(
				action.menu ?? [
					{
						href: action.href,
						id: action.id,
						label: action.label,
						symbol: action.symbol
					} satisfies ToolbarMenuItemOptions
				],
				item => ({...item, disabled: action.disabled === true || item.disabled === true})
			)
		)
	}
}

export function toolbarView<M>(
	h: Html.H<M>,
	shown: Option.Option<ToolbarOptions>,
	scope: string,
	label: string,
	look: {icons?: boolean | undefined} = {}
) {
	const toolbar = Option.getOrUndefined(shown)
	if (toolbar === undefined || Array.isReadonlyArrayEmpty(toolbar.actions)) return undefined
	// A narrow screen folds a range and its neighbours into the toolbar's own popover menu.
	const folds =
		Array.some(toolbar.actions, action => toolbarRange(action) !== undefined) &&
		Array.some(
			toolbar.actions,
			action => action.menu !== undefined && !(scope === 'detail' && action.symbol === 'ellipsis')
		)
	const overflow = folds
		? Array.flatMap(toolbar.actions, action => {
				const range = toolbarRange(action)
				if (range !== undefined) return Array.map(range, item => ({...item, overflow: true as const}))
				if (action.menu !== undefined) return Array.empty<ToolbarMenuItemOptions>()
				return [
					{
						disabled: action.disabled,
						id: action.id,
						label: action.label,
						overflow: true as const,
						symbol: action.symbol
					}
				]
			})
		: Array.empty<ToolbarMenuItemOptions>()
	const narrow = look.icons === true ? narrowOverflow(toolbar.actions) : narrowOverflow([])
	const narrowId = `design-menu-${scope}-${narrow.id}`
	return h.div
		.class('design-toolbar')
		.attrs({'aria-label': label, role: 'group'})
		.children(
			// A named action either dispatches its existing binding or opens its own scoped popover.
			Array.map(toolbar.actions, action => {
				const past = Array.contains(narrow.folded, action) && 'design-toolbar-past'
				const range = toolbarRange(action)
				if (range !== undefined) {
					return Segmented(
						h,
						action.label,
						Array.map(range, item => ({...item, disabled: action.disabled === true || item.disabled === true})),
						toolbar.choose
					)
						.key(action.id)
						.id(`design-range-${scope}-${action.id}`)
						.class('design-segmented design-range', folds && 'design-toolbar-folded')
				}
				if (scope === 'detail' && action.symbol === 'ellipsis' && action.menu !== undefined) {
					return h.div
						.key(action.id)
						.class('design-action-set')
						.children(
							Array.map(action.menu, item =>
								toolbar.choose(
									ControlButton(h, {
										destructive: item.destructive,
										disabled: action.disabled === true || item.disabled === true
									})
										.key(item.id)
										.attr(
											'aria-pressed',
											Option.getOrUndefined(
												Option.map(Option.fromUndefinedOr(item.checked), checked => `${checked}` as const)
											)
										)
										.children(actionLabel(item.label)),
									'click',
									() => Option.some(item.id)
								)
							)
						)
				}
				// A header draws every action as its glyph, a menu's too.
				const symbol = Option.filter(Option.fromUndefinedOr(action.symbol), () => look.icons === true)
				if (action.href !== undefined && action.menu === undefined) {
					return h.a
						.key(action.id)
						.class(
							'design-control design-icon-control',
							Option.isSome(symbol) && 'design-toolbar-symbol',
							folds && 'design-toolbar-folded',
							past
						)
						.attrs({
							'aria-label': actionLabel(action.label),
							href: action.href,
							rel: 'noreferrer',
							target: '_blank',
							title: actionLabel(action.label)
						})
						.children(actionContent(h, action, symbol))
				}
				const button = Button(h, {props: {disabled: action.disabled}})
					.class('design-control design-icon-control', Option.isSome(symbol) && 'design-toolbar-symbol')
					.attrs({'aria-label': actionLabel(action.label), title: actionLabel(action.label)})
					.children(actionContent(h, action, symbol))
				if (action.menu === undefined) {
					return toolbar.choose(button.class(folds && 'design-toolbar-folded', past).key(action.id), 'click', () =>
						action.disabled === true || Array.countBy(toolbar.actions, other => other.id === action.id) !== 1
							? Option.none()
							: Option.some(action.id)
					)
				}
				const id = `design-menu-${scope}-${encodeURIComponent(action.id)}`
				const extra = folds && action.symbol !== 'ellipsis' ? Array.empty<ToolbarMenuItemOptions>() : overflow
				return h.div
					.key(action.id)
					.class(past)
					.attr('data-action', action.id)
					.children(
						button.attrs({'aria-controls': id, popovertarget: id}),
						Menu(h, {choose: toolbar.choose, id, items: [...action.menu, ...extra], label: action.label}).attr(
							'popover',
							'auto'
						)
					)
			}),
			Array.isReadonlyArrayNonEmpty(narrow.items) &&
				h.div
					.key('narrow-more')
					.class('design-toolbar-overflow')
					.children(
						Button(h, {props: {}})
							.class('design-control design-icon-control design-toolbar-symbol')
							.attrs({'aria-controls': narrowId, 'aria-label': 'More', popovertarget: narrowId, title: 'More'})
							.children(Icon(h, 'ellipsis', ICON_SIZE)),
						Menu(h, {choose: toolbar.choose, id: narrowId, items: narrow.items, label: 'More'}).attr('popover', 'auto')
					)
		)
}

// A sheet over another is drawn inside the lower one's body, so the lower stays open under it.
export function Sheet<M, R>(h: Html.H<M>, options: SheetOptions<View.Input<M, R>>) {
	// A closed sheet stays drawn, so closing can ease out as opening rose in. A backdrop click asks to cancel, as Escape does.
	const dialog = h.dialog
		.modal(options.open)
		.attr('closedby', 'any')
		.on('cancel', Function.constUndefined, {preventDefault: 'always'})

	return (options.pending === true ? dialog : options.dismiss(dialog, 'cancel'))
		.class('design-sheet')
		.attr('aria-label', options.label)
		.style({
			...webStyle(workbenchStyles.sheet),
			border: '0',
			borderRadius: '0',
			boxSizing: 'border-box',
			color: colors.ink,
			display: undefined,
			fontFamily: FONT,
			height: pipe(
				Option.fromUndefinedOr(options.height),
				Option.map(fraction => `${fraction * 100}dvh`),
				Option.getOrUndefined
			),
			inset: 'auto 0 0',
			margin: '0 auto',
			maxHeight: '100dvh',
			paddingBottom: 'max(20px, env(safe-area-inset-bottom))',
			width: 'min(100%, 540px)'
		})
		.children(
			h.header
				.class('design-sheet-heading')
				.children(
					h.h2.children(options.label),
					toolbarView(h, Option.fromUndefinedOr(options.toolbar), 'sheet', 'Sheet actions')
				),
			h.div.style({flex: '1', minHeight: '0', overflowY: 'auto'}).children(paneChildren(Option.some(options.body))),
			options.actions !== undefined &&
				h.div
					.style(webStyle(workbenchStyles.sheetActions))
					.children(paneChildren(Option.fromUndefinedOr(options.actions)))
		)
}

// The actions as cells of the hard header.
export function HeaderActions<M>(h: Html.H<M>, toolbar: ToolbarOptions) {
	return toolbarView(h, Option.some(toolbar), 'header', 'Actions', {icons: true})
}
