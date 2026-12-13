import {Array, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {NavigateMenu} from './focus.ts'
import {actionLabel} from './status.ts'
import {ICON_SIZE, Icon} from './style.ts'

import {checkedActions} from '#src/shared/model.ts'
import type {ToolbarActionOptions, ToolbarMenuItemOptions, ToolbarOptions} from '#src/shared/model.ts'
import {colors} from '#src/shared/styles.ts'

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

// The popover under a menu; its items are each its symbol and label, destructive ones in red after a separator.
export function Menu<M>(
	h: Html.H<M>,
	options: {choose: ToolbarOptions['choose']; id?: string; items: readonly ToolbarMenuItemOptions[]; label: string}
) {
	return h.div
		.class('design-menu')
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
					item.symbol !== undefined && Icon(h, item.symbol, ICON_SIZE),
					h.span.style({flex: '1', minWidth: '0', overflowWrap: 'anywhere'}).children(actionLabel(item.label))
				]
				return [
					item.destructive === true &&
						options.items[index - 1]?.destructive !== true &&
						index > 0 &&
						h.div
							.key(`${item.id}-separator`)
							.attr('role', 'separator')
							.style({backgroundColor: colors.rule, height: '1px', margin: '4px 6px'}),
					Option.match(Option.fromUndefinedOr(item.disabled === true ? undefined : item.href), {
						onNone: () =>
							options.choose(
								Button(h, {props: {disabled: item.disabled}})
									.key(item.id)
									.class('design-menu-item')
									.attrs({
										'aria-pressed': pipe(
											Option.fromUndefinedOr(item.checked),
											Option.map(checked => `${checked}` as const),
											Option.getOrUndefined
										)
									})
									.style({...look, color: item.destructive === true ? colors.error : colors.ink})
									.children(...content, item.checked === true && Icon(h, 'checkmark', ICON_SIZE)),
								'click',
								() => (item.disabled === true ? Option.none() : Option.some(item.id))
							),
						onSome: href =>
							h.a
								.key(item.id)
								.class('design-menu-item')
								.attrs({href, rel: 'noreferrer', target: '_blank'})
								.style({
									...look,
									alignItems: 'center',
									boxSizing: 'border-box',
									display: 'flex',
									textDecoration: 'none'
								})
								.children(content)
					})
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
		.attr('role', 'status')
		.children(Icon(h, 'exclamationmark.circle', 14), text)
}

export function Notice<M>(h: Html.H<M>, text: string) {
	return h.div
		.class('design-notice')
		.style({padding: '8px 12px'})
		.children(
			h.p
				.attr('role', 'status')
				.style({color: colors.secondary, fontSize: '13px', lineHeight: '18px', margin: '0'})
				.children(text)
		)
}

// A narrow header keeps its first action and folds the rest into one More menu, as the system toolbar does; an existing More gives up its items to it.
export function narrowOverflow(actions: readonly ToolbarActionOptions[]) {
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
