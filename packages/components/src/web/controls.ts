import {Number, Array, Option, Struct, pipe} from 'effect'

import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {NavigateMenu} from './focus.ts'
import {ICON_SIZE, Icon} from './style.ts'

import {Control, checkedActions} from '#src/shared/model.ts'
import type {MenuItem, ToolbarAction, ToolbarOptions} from '#src/shared/model.ts'
import {colors} from '#src/shared/styles.ts'
import {row} from '#src/web/styles.ts'

// A square-edged control at least 44 wide, with the workbench's 28-point rows.
const BUTTON = {
	alignItems: 'center',
	backgroundColor: colors.raised,
	borderColor: colors.rule,
	borderRadius: '0px',
	borderStyle: 'solid',
	borderWidth: '1px',
	display: 'flex',
	justifyContent: 'center',
	minHeight: '28px',
	minWidth: '44px',
	paddingInline: '10px'
} as const

const control = {...BUTTON, border: '0', color: colors.ink, cursor: 'pointer', fontFamily: 'var(--font-sans)'}

// What the web shows for an action: its own words where they differ from the iPhone's.
export function webLabel(item: Control) {
	return Option.getOrElse(item.webLabel, () => item.label)
}

// The popover under a menu; its items are each its symbol and label, destructive ones in red after a separator.
export function Menu<M>(
	h: Html.H<M>,
	options: {choose: ToolbarOptions['choose']; id?: string; items: readonly MenuItem[]; label: string}
) {
	return h.div
		.style({
			background: colors.surface,
			border: '1px solid var(--design-rule)',
			borderRadius: '0',
			boxShadow: '0 6px 22px #0003',
			boxSizing: 'border-box',
			color: colors.ink,
			font: 'inherit',
			inlineSize: 'max-content',
			inset: 'auto',
			margin: '6px 0',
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
			Array.flatMap(checkedActions(options.items), (item, index) => {
				// A command and a link look alike: the symbol, then the label taking the row.
				const look = {
					...control,
					backgroundColor: 'transparent',
					gap: '8px',
					justifyContent: 'flex-start',
					minHeight: '44px',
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
							.style({backgroundColor: colors.rule, height: '1px', margin: '4px 6px'}),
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

export function readNotice<M>(h: Html.H<M>, text: string) {
	return h.div
		.key('notice')
		.class('split-notice')
		.style({...row, borderBlockEnd: '1px solid var(--lyra-border)', color: colors.warning, padding: '6px 14px'})
		.attr('role', 'status')
		.children(Icon(h, 'exclamationmark.circle', 14), text)
}

export function Notice<M>(h: Html.H<M>, text: string) {
	return h.div
		.style({padding: '8px 12px'})
		.children(
			h.p
				.attr('role', 'status')
				.style({color: colors.secondary, fontSize: '13px', lineHeight: '18px', margin: '0'})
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
