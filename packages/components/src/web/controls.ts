import {Array, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {NavigateMenu} from './focus.ts'
import {actionLabel} from './status.ts'
import {FONT, ICON_SIZE, Icon, webStyle} from './style.ts'

import type {Press, ToolbarMenuItemOptions, ToolbarOptions} from '#src/shared/model.ts'
import {colors, workbenchStyles} from '#src/shared/styles.ts'

const control = {
	...webStyle(workbenchStyles.control),
	border: '0',
	color: colors.ink,
	cursor: 'pointer',
	fontFamily: FONT
}

// A menu's items: each is its symbol and label, destructive ones in red after a separator.
export function menuItems<M>(
	h: Html.H<M>,
	options: {choose: ToolbarOptions['choose']; items: readonly ToolbarMenuItemOptions[]}
) {
	return Array.flatMap(options.items, (item, index) => {
		// A command and a link look alike: the symbol, then the label taking the row.
		const look = {
			...control,
			backgroundColor: 'transparent',
			gap: '8px',
			justifyContent: 'flex-start',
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
			Option.match(Option.fromUndefinedOr(item.href), {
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
								),
								...(item.overflow === true && {'data-overflow': ''})
							})
							.style({...look, color: item.destructive === true ? colors.error : colors.ink})
							.children(...content, item.checked === true && Icon(h, 'checkmark', ICON_SIZE)),
						'click',
						() =>
							item.disabled === true || Array.countBy(options.items, other => other.id === item.id) !== 1
								? Option.none()
								: Option.some(item.id)
					),
				onSome: href =>
					h.a
						.key(item.id)
						.class('design-menu-item')
						.attrs({href, rel: 'noreferrer', target: '_blank'})
						.style({...look, alignItems: 'center', boxSizing: 'border-box', display: 'flex', textDecoration: 'none'})
						.children(content)
			})
		]
	})
}

// The popover under a menu.
export function Menu<M>(
	h: Html.H<M>,
	options: {choose: ToolbarOptions['choose']; id?: string; items: readonly ToolbarMenuItemOptions[]; label: string}
) {
	return h.div
		.class('design-menu')
		.attrs({'aria-label': options.label, id: options.id, role: 'group'})
		.onMount(NavigateMenu({}))
		.children(menuItems(h, options))
}

export function ControlButton<M>(
	h: Html.H<M>,
	options: {destructive?: boolean | undefined; disabled?: boolean | undefined}
) {
	return h.button
		.class('design-control design-button')
		.attr('type', 'button')
		.disabled(options.disabled === true)
		.style({...webStyle(workbenchStyles.control), ...(options.destructive === true && {color: colors.error})})
}

export function Notice<M>(h: Html.H<M>, text: string, retry: Option.Option<Press>) {
	return h.div
		.class('design-notice')
		.style({padding: '8px 12px'})
		.children(
			h.p
				.attr('role', 'status')
				.style({...webStyle(workbenchStyles.line), margin: '0'})
				.children(text),
			Option.getOrUndefined(
				Option.map(retry, press => press(ControlButton(h, {disabled: false}), 'click').children('Retry'))
			)
		)
}

export function Segmented<M>(
	h: Html.H<M>,
	label: string,
	items: readonly ToolbarMenuItemOptions[],
	choose: ToolbarOptions['choose']
) {
	return h.div
		.class('design-segmented')
		.attrs({'aria-label': label, role: 'group'})
		.children(
			Array.map(items, item =>
				choose(
					ControlButton(h, {destructive: item.destructive, disabled: item.disabled})
						.key(item.id)
						.attr(
							'aria-pressed',
							Option.getOrUndefined(Option.map(Option.fromUndefinedOr(item.checked), value => `${value}` as const))
						)
						.children(item.label),
					'click',
					() => Option.some(item.id)
				)
			)
		)
}
