import './system.css'

import {Number, Array, Filter, HashSet, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'
import {Button as KitButton} from 'effect/ui/kit'

import {NavigateMenu} from './focus.ts'
import {Icon} from './icon.ts'
import {DELETE_KEY, RowLink, menuKeys} from './menu.ts'
import {keyLabel} from './platform.ts'
import {Avatar} from './status.ts'

import {Control, Profile, checkedActions} from '#src/shared/model.ts'
import type {MenuItem, SymbolName, ToolbarAction, ToolbarOptions} from '#src/shared/model.ts'
import {pickMenu} from '#src/shared/range.ts'
import type {PickOptions} from '#src/shared/range.ts'

// A button's weight: the default fill, the primary action in the ink, a ghost with no fill, or a destructive one in the failure colour.
export type ButtonVariant = typeof ButtonVariant.Type
export const ButtonVariant = Schema.Literals(['default', 'ghost', 'primary', 'danger'])

export type ButtonOptions = {
	readonly disabled?: boolean | undefined
	// The form it submits, which makes it the form's submit button.
	readonly form?: string | undefined
	readonly submit?: boolean | undefined
	readonly variant?: ButtonVariant | undefined
}

function variantOf(variant: Option.Option<ButtonVariant>) {
	return Option.getOrUndefined(Option.filter(variant, chosen => chosen !== 'default'))
}

// The one button: 32 px, its label after an optional symbol.
export function Button<M>(h: Html.H<M>, options: ButtonOptions = {}) {
	return KitButton(h, {
		props: {
			disabled: options.disabled === true,
			type: options.submit === true || Predicate.isNotUndefined(options.form) ? 'submit' : 'button'
		}
	})
		.class('ui-button')
		.attrs({'data-variant': variantOf(Option.fromUndefinedOr(options.variant)), form: options.form})
}

// A button in an MCP view that calls one of its app's tools through the host with `arguments`, the tool's input encoded as JSON by its own schema, then draws the view again from the opening tool's fresh answer, such as Mark read on a chapter. Outside a view it does nothing.
export function ToolButton<M>(
	h: Html.H<M>,
	options: {readonly arguments: string; readonly label: string; readonly tool: Lowercase<string>}
) {
	return Button(h, {variant: 'ghost'})
		.attrs({'data-arguments': options.arguments, 'data-tool': options.tool})
		.children(options.label)
}

// A link that looks like a button, such as Download; `external` opens it in a new tab.
export function LinkButton<M>(
	h: Html.H<M>,
	options: {readonly external?: boolean; readonly href: string; readonly variant?: ButtonVariant}
) {
	return h.a
		.class('ui-button')
		.attrs({
			'data-variant': variantOf(Option.fromUndefinedOr(options.variant)),
			href: options.href,
			...(options.external === true && {rel: 'noreferrer', target: '_blank'})
		})
}

// A button that is only its symbol, or a person's picture; its label names it for VoiceOver and on hover.
export function IconButton<M>(
	h: Html.H<M>,
	options: {
		readonly danger?: boolean | undefined
		readonly disabled?: boolean | undefined
		readonly label: string
		// The person it stands for, such as the signed-in account: their picture, or initial, in place of the symbol.
		readonly person?: Option.Option<Profile>
		readonly pressed?: boolean | undefined
		readonly symbol: SymbolName
	}
) {
	return KitButton(h, {props: {disabled: options.disabled === true}})
		.class('ui-icon-button')
		.attrs({
			'aria-label': options.label,
			'aria-pressed': Predicate.isUndefined(options.pressed) ? undefined : `${options.pressed}`,
			'data-danger': options.danger === true ? '' : undefined,
			title: options.label
		})
		.children(
			Option.match(Option.flatten(Option.fromUndefinedOr(options.person)), {
				onNone: () => Icon(h, options.symbol),
				onSome: person => Avatar(h, {initial: Profile.initial(person), url: person.avatar})
			})
		)
}

// A choice of views or ranges, each segment from `SegmentButton` or `SegmentLink`.
export function Segmented<M>(h: Html.H<M>, label: string) {
	return h.div.class('ui-segmented').attrs({'aria-label': label, role: 'group'})
}

export type SegmentOptions = {
	readonly count?: number | undefined
	readonly current: boolean
	readonly label: string
	// Only where the pane is wide, such as a range's 30d beside its shorter spans; a narrow pane keeps the rest on one line.
	readonly wide?: boolean | undefined
}

function segmentContent<M>(h: Html.H<M>, options: SegmentOptions) {
	return [
		options.label,
		Predicate.isNotUndefined(options.count) && h.span.class('ui-count').children(`${options.count}`)
	]
}

// A segment the screen answers in place, such as a range.
export function SegmentButton<M>(h: Html.H<M>, options: SegmentOptions) {
	return (
		KitButton(h, {props: {}})
			// The span shown always stands, however narrow the pane: only a wide choice not chosen gives way.
			.attrs({
				'aria-pressed': options.current ? 'true' : 'false',
				'data-wide': options.wide === true && !options.current ? '' : undefined
			})
			.children(...segmentContent(h, options))
	)
}

// A segment that is a page of its own, which a plain click opens in place through `RowLink`'s open.
export function SegmentLink<M>(h: Html.H<M>, options: SegmentOptions & {readonly href: string}) {
	return RowLink(h, Option.some(options.href))
		.attr('aria-current', options.current ? 'page' : undefined)
		.children(...segmentContent(h, options))
}

// A key that does something, such as / for search, written as this platform writes it.
export function Kbd<M>(h: Html.H<M>, key: string) {
	return h.kbd.class('ui-kbd').attr('aria-hidden', 'true').children(keyLabel(key))
}

// The search over a list: the field the screen wires, under its glass, with the key that focuses it.
export function Search<M>(h: Html.H<M>, input: View.Input<M>, options: {readonly shortcut?: string} = {}) {
	return h.label
		.class('ui-search')
		.attr('role', 'search')
		.children(
			Icon(h, 'magnifyingglass', 14),
			input,
			Predicate.isNotUndefined(options.shortcut) && Kbd(h, options.shortcut)
		)
}

// A form's field: its label over the control, and why the value was refused under it.
export function Field<M>(
	h: Html.H<M>,
	options: {
		readonly control: View.Input<M>
		readonly error?: string | undefined
		readonly id: string
		readonly label: string
	}
) {
	return h.div
		.class('ui-field')
		.children(
			h.label.attr('for', options.id).children(options.label),
			options.control,
			Predicate.isNotUndefined(options.error) && h.p.attr('role', 'alert').children(options.error)
		)
}

// The search field a screen wires inside `Search`, named by `label`, which is its placeholder unless it has one.
export function SearchInput<M>(h: Html.H<M>, options: {readonly label: string; readonly placeholder?: string}) {
	return h.input.attrs({
		'aria-label': options.label,
		autocapitalize: 'none',
		autocomplete: 'off',
		enterkeyhint: 'search',
		placeholder: options.placeholder ?? options.label,
		spellcheck: 'false',
		type: 'search'
	})
}

// A form a screen wires, its fields checked by the screen rather than the browser; a button outside it submits it through `id`.
export function Form<M>(h: Html.H<M>, id: string) {
	return h.form.attrs({id, novalidate: ''})
}

// The text field a screen wires.
export function Input<M>(h: Html.H<M>, options: {readonly id?: string; readonly invalid?: boolean} = {}) {
	return h.input
		.class('ui-input')
		.attrs({'aria-invalid': options.invalid === true ? 'true' : undefined, id: options.id})
}

// What the web shows for an action: its own words where they differ from the iPhone's.
export function webLabel(item: Control) {
	return Option.getOrElse(item.webLabel, () => item.label)
}

// A menu item pairs a symbol with its label. Destructive commands follow a separator. The account menu heads its items with its account, after its picture or initial.
export function Menu<M>(
	h: Html.H<M>,
	options: {
		choose: ToolbarOptions['choose']
		id?: string
		items: readonly MenuItem[]
		// Each item's own key at its end, as a row's menu has.
		keyed?: boolean
		label: string
		profile?: Option.Option<Profile>
		prompt?: string
	}
) {
	const keys =
		options.keyed === true
			? menuKeys(
					Array.map(options.items, item => ({
						destructive: Control.isAnyOf(['Command'])(item) && item.destructive,
						label: webLabel(item)
					}))
				)
			: []
	return h.div
		.class('ui-menu')
		.attr('data-menu', '')
		.attrs({'aria-label': options.label, id: options.id, role: 'group'})
		.onMount(NavigateMenu({}))
		.children(
			Predicate.isNotUndefined(options.prompt) && h.div.class('ui-menu-note').children(options.prompt),
			Array.flatMap(checkedActions(options.items), (item, index) => {
				if (item.id === 'account' && item.disabled) {
					return [
						h.div
							.key(item.id)
							.class('ui-menu-account')
							.children(
								pipe(
									Option.fromUndefinedOr(options.profile),
									Option.flatten,
									Option.map(profile => Avatar(h, {initial: Profile.initial(profile), url: profile.avatar})),
									Option.getOrUndefined
								),
								h.span.children(webLabel(item))
							)
					]
				}
				const content = [
					Option.getOrUndefined(Option.map(item.symbol, symbol => Icon(h, symbol))),
					h.span.children(webLabel(item))
				]
				const key = Option.getOrUndefined(Option.flatten(Array.get(keys, index)))
				const hint = Predicate.isNotUndefined(key) && Kbd(h, key === DELETE_KEY ? '⌫' : key)
				const destructive = Control.isAnyOf(['Command'])(item) && item.destructive
				const danger = destructive ? '' : undefined
				const checked = Control.isAnyOf(['Choice'])(item) ? Option.some(item.checked) : Option.none()
				const previous = Option.fromUndefinedOr(options.items[Number.decrement(index)])
				return [
					destructive &&
						!Option.exists(previous, before => Control.isAnyOf(['Command'])(before) && before.destructive) &&
						index > 0 &&
						h.div.key(`${item.id}-separator`).class('ui-menu-separator').attr('role', 'separator'),
					Control.isAnyOf(['Link'])(item) && !item.disabled
						? h.a
								.key(item.id)
								.class('ui-menu-item')
								.attr('data-menu-item', '')
								.attrs({'aria-keyshortcuts': key, href: item.href, rel: 'noreferrer', target: '_blank'})
								.children(content, hint)
						: options.choose(
								KitButton(h, {props: {disabled: item.disabled}})
									.key(item.id)
									.class('ui-menu-item')
									.attrs({
										'aria-keyshortcuts': key,
										'aria-pressed': Option.getOrUndefined(Option.map(checked, chosen => `${chosen}` as const)),
										'data-danger': danger,
										'data-menu-item': ''
									})
									.children(...content, Option.contains(checked, true) && Icon(h, 'checkmark'), hint),
								'click',
								() => (item.disabled ? Option.none() : Option.some(item.id))
							)
				]
			})
		)
}

// A narrow header keeps its first action and folds the rest into one More menu, as the system toolbar does; an existing More gives up its items to it.
function narrowOverflow(actions: readonly ToolbarAction[]) {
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

// A header's actions: icon buttons, menus behind theirs, and the primary action last as a labelled button in the ink.
export function Toolbar<M>(h: Html.H<M>, toolbar: ToolbarOptions) {
	if (Array.isReadonlyArrayEmpty(toolbar.actions)) return undefined
	const actions = checkedActions(toolbar.actions)
	const [primary, secondary] = Array.partition(actions, Filter.fromPredicate(Struct.get('primary')))
	const ordered = [...secondary, ...primary]
	const narrow = narrowOverflow(actions)
	const folded = HashSet.fromIterable(Array.map(narrow.folded, Struct.get('id')))
	const narrowId = `ui-menu-${narrow.id}`
	return h.div
		.class('ui-toolbar')
		.attrs({'aria-label': actions.length > 1 ? 'Actions' : undefined, role: actions.length > 1 ? 'group' : undefined})
		.children(
			Array.map(ordered, action => {
				const folds = HashSet.has(folded, action.id) ? '' : undefined
				const label = webLabel(action)
				const danger = Control.isAnyOf(['Command'])(action) && action.destructive
				const fallback: SymbolName = action.primary ? 'plus' : 'ellipsis'
				const symbol = Option.getOrElse(action.symbol, () => fallback)
				const variant = danger ? 'danger' : 'primary'
				if (Control.isAnyOf(['Link'])(action) && !action.disabled) {
					return action.primary
						? LinkButton(h, {external: true, href: action.href, variant: 'primary'})
								.key(action.id)
								.attr('data-folds', folds)
								.children(Option.isSome(action.symbol) && Icon(h, symbol, 14), label)
						: h.a
								.key(action.id)
								.class('ui-icon-button')
								.attrs({
									'aria-label': label,
									'data-folds': folds,
									href: action.href,
									rel: 'noreferrer',
									target: '_blank',
									title: label
								})
								.children(Icon(h, symbol))
				}
				const person = Control.isAnyOf(['Menu'])(action) ? action.profile : Option.none<Profile>()
				const button = action.primary
					? Button(h, {disabled: action.disabled, variant}).children(
							Option.isSome(action.symbol) && Icon(h, symbol, 14),
							label
						)
					: IconButton(h, {danger, disabled: action.disabled, label, person, symbol})
				if (!Control.isAnyOf(['Menu'])(action)) {
					return toolbar.choose(button.key(action.id).attr('data-folds', folds), 'click', () =>
						action.disabled ? Option.none() : Option.some(action.id)
					)
				}
				const id = `ui-menu-${encodeURIComponent(action.id)}`
				return h.div
					.key(action.id)
					.attrs({'data-action': action.id, 'data-folds': folds})
					.children(
						button.attrs({'aria-controls': id, popovertarget: id}),
						Menu(h, {
							choose: toolbar.choose,
							id,
							items: action.items,
							label: action.label,
							profile: action.profile
						}).attr('popover', 'auto')
					)
			}),
			Array.isReadonlyArrayNonEmpty(narrow.items) &&
				h.div
					.key('narrow-more')
					.class('ui-toolbar-overflow')
					.children(
						IconButton(h, {label: 'More', symbol: 'ellipsis'}).attrs({
							'aria-controls': narrowId,
							popovertarget: narrowId
						}),
						Menu(h, {choose: toolbar.choose, id: narrowId, items: narrow.items, label: 'More'}).attr('popover', 'auto')
					)
		)
}

// A page's pick menu in its header, before its range: a button named by the choice shown, such as `Stash`, opening every choice with the shown one checked.
export function PickMenu<M>(h: Html.H<M>, options: PickOptions) {
	const menu = pickMenu(options)
	const key = String.toLowerCase(options.name)
	const id = `ui-menu-${key}`
	return h.div
		.key(key)
		.attr('data-action', key)
		.children(
			Button(h)
				.attrs({
					'aria-controls': id,
					'aria-label': `${options.name}, ${menu.label}`,
					popovertarget: id,
					title: options.name
				})
				.children(menu.label, Icon(h, 'chevron.down', 12)),
			Menu(h, {choose: options.choose, id, items: menu.items, label: options.name}).attr('popover', 'auto')
		)
}
