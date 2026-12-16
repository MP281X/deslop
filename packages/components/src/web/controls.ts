import {Number, Array, Option, Predicate, Struct, pipe} from 'effect'

import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {NavigateMenu} from './focus.ts'
import {ICON_SIZE, Icon} from './style.ts'

import {Control, checkedActions} from '#src/shared/model.ts'
import type {MenuItem, ToolbarAction, ToolbarOptions} from '#src/shared/model.ts'
import {colors} from '#src/shared/tokens.ts'

// A secondary button: an edge on the canvas, 32 px high.
const BUTTON = {
	alignItems: 'center',
	backgroundColor: 'transparent',
	borderColor: colors.edge,
	borderRadius: '6px',
	borderStyle: 'solid',
	borderWidth: '1px',
	display: 'flex',
	font: '500 14px/20px var(--font-sans)',
	justifyContent: 'center',
	minHeight: '32px',
	paddingInline: '12px'
} as const

const control = {...BUTTON, border: '0', color: colors.ink, cursor: 'pointer'}

// What the web shows for an action: its own words where they differ from the iPhone's.
export function webLabel(item: Control) {
	return Option.getOrElse(item.webLabel, () => item.label)
}

// The popover under a menu, the one elevated surface: items sit 4 px inside it, so their radius is 10 − 4 = 6. Each is its symbol and label, destructive ones in red after a separator.
export function Menu<M>(
	h: Html.H<M>,
	options: {choose: ToolbarOptions['choose']; id?: string; items: readonly MenuItem[]; label: string; prompt?: string}
) {
	return h.div
		.style({
			background: colors.overlay,
			border: `1px solid ${colors.edge}`,
			borderRadius: '10px',
			boxShadow: `0 8px 24px ${colors.scrim}`,
			boxSizing: 'border-box',
			color: colors.ink,
			font: 'inherit',
			inlineSize: 'max-content',
			inset: 'auto',
			margin: '4px 0',
			maxBlockSize: 'calc(100dvh - 24px)',
			maxInlineSize: 'calc(100dvw - 24px)',
			minInlineSize: 'min(160px, 100dvw - 24px)',
			overflowY: 'auto',
			overscrollBehaviorY: 'contain',
			padding: '4px',
			positionArea: 'block-end span-inline-start',
			positionTryFallbacks: 'flip-block, flip-inline, flip-block flip-inline'
		})
		.attr('data-menu', '')
		.attrs({'aria-label': options.label, id: options.id, role: 'group'})
		.onMount(NavigateMenu({}))
		.children(
			Predicate.isNotUndefined(options.prompt) &&
				h.div
					.style({color: colors.ink2, fontSize: '13px', maxWidth: '240px', overflowWrap: 'anywhere', padding: '8px'})
					.children(options.prompt),
			Array.flatMap(checkedActions(options.items), (item, index) => {
				// A command and a link look alike: the symbol, then the label taking the row.
				const look = {
					...control,
					font: 'inherit',
					gap: '8px',
					justifyContent: 'flex-start',
					minHeight: '28px',
					paddingInline: '8px',
					textAlign: 'start',
					width: '100%'
				}
				const content = [
					Option.getOrUndefined(Option.map(item.symbol, symbol => Icon(h, symbol, ICON_SIZE))),
					h.span.style({flex: '1', minWidth: '0', overflowWrap: 'anywhere'}).children(webLabel(item))
				]
				const destructive = Control.isAnyOf(['Command'])(item) && item.destructive
				const checked = Control.isAnyOf(['Choice'])(item) ? Option.some(item.checked) : Option.none()
				const ink = destructive ? colors.error : colors.ink
				const previous = Option.fromUndefinedOr(options.items[Number.decrement(index)])
				return [
					destructive &&
						!Option.exists(previous, before => Control.isAnyOf(['Command'])(before) && before.destructive) &&
						index > 0 &&
						h.div
							.key(`${item.id}-separator`)
							.attr('role', 'separator')
							.style({backgroundColor: colors.hairline, height: '1px', margin: '4px -4px'}),
					Control.isAnyOf(['Link'])(item) && !item.disabled
						? h.a
								.key(item.id)
								.class('design-menu-item')
								.attr('data-menu-item', '')
								.attrs({href: item.href, rel: 'noreferrer', target: '_blank'})
								.style({
									...look,
									alignItems: 'center',
									boxSizing: 'border-box',
									display: 'flex',
									textDecoration: 'none'
								})
								.children(content)
						: options.choose(
								Button(h, {props: {disabled: item.disabled}})
									.key(item.id)
									.class('design-menu-item')
									.attr('data-menu-item', '')
									.attrs({'aria-pressed': Option.getOrUndefined(Option.map(checked, chosen => `${chosen}` as const))})
									.style({...look, color: ink})
									.children(...content, Option.contains(checked, true) && Icon(h, 'checkmark', ICON_SIZE)),
								'click',
								() => (item.disabled ? Option.none() : Option.some(item.id))
							)
				]
			})
		)
}

export function ControlButton<M>(
	h: Html.H<M>,
	options: {destructive?: boolean | undefined; disabled?: boolean | undefined}
) {
	return h.button
		.class('design-control design-button')
		.attr('type', 'button')
		.disabled(options.disabled === true)
		.style({...BUTTON, ...(options.destructive === true && {color: colors.error})})
}

// Keep a refresh failure out of the scroll layout. The dot opens its explanation.
export function readNotice<M>(h: Html.H<M>, text: string, pane: string) {
	const id = `read-notice-${pane}`
	return h.span
		.key('notice')
		.class('split-notice')
		.children(
			h.button.attrs({'aria-label': text, popovertarget: id, title: text, type: 'button'}),
			h.span.attrs({id, popover: 'auto', role: 'status'}).children(text)
		)
}

export function Notice<M>(h: Html.H<M>, text: string) {
	return h.div
		.style({padding: '8px 12px'})
		.children(
			h.p
				.attr('role', 'status')
				.style({color: colors.ink3, font: '400 12px/16px var(--font-sans)', letterSpacing: '0', margin: '0'})
				.children(text)
		)
}

// A narrow header keeps its first action and folds the rest into one More menu, as the system toolbar does; an existing More gives up its items to it.
export function narrowOverflow(actions: readonly ToolbarAction[]) {
	const kept = Option.getOrUndefined(
		Array.findFirst(
			actions,
			action => !(Control.isAnyOf(['Menu'])(action) && Option.contains(action.symbol, 'ellipsis'))
		)
	)
	const folded = actions.length < 3 ? Array.empty<ToolbarAction>() : Array.filter(actions, action => action !== kept)
	return {
		folded,
		id: encodeURIComponent(pipe(folded, Array.map(Struct.get('id')), Array.join('-'))),
		items: Array.flatMap(folded, action =>
			Control.isAnyOf(['Menu'])(action)
				? Array.map(action.items, item => ({...item, disabled: action.disabled || item.disabled}))
				: [action]
		)
	}
}
