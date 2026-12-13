import {Array, Option, Predicate, Schema, pipe} from 'effect'

// oxlint-disable-next-line eslint/no-restricted-imports -- Expo UI ships the SF Symbol names, which the web and iPhone share
import type {ImageProps} from '@expo/ui/swift-ui'
import type {View} from 'effect/ui'

export type Selection = {
	back: View.Part<string, [event: string]>
	id: Option.Option<string>
	select: View.Part<string, [event: string, id: string]>
}

// An event binding with its message arguments already given.
export type Press = Selection['back']

// The name of a symbol SF Symbols ships, so a misspelt one does not compile.
export type SFSymbol = NonNullable<ImageProps['systemName']>

export type ButtonOptions = {
	// Drawn in the error colour, for what can't be undone.
	destructive?: boolean | undefined
	disabled?: boolean | undefined
	label: string
	press: Press
}

export type SheetOptions<Content> = {
	actions?: Content | PaneContent<PaneLeaf<Content>>
	// A sheet that grows at its end, such as logs, opens at its bottom and follows what arrives.
	anchor?: 'bottom' | undefined
	body: Content | PaneContent<PaneLeaf<Content>>
	dismiss: Selection['back']
	// A failure the iPhone shows as the system's alert, titled by `label`, never as a sheet.
	failure?: FailureOptions | undefined
	label: string
	// Use stable medium and large heights for a stream such as logs.
	large?: boolean | undefined
	open: boolean
	// A submit in flight: its ✓ waits as a spinner, while ✕ and the swipe still close the sheet.
	pending?: boolean | undefined
	toolbar?: ToolbarOptions | undefined
}

// Why an action failed, in one line, and the way to ask again when asking can help.
export type FailureOptions = {cause: string; retry?: Press | undefined}

export type PaneContent<Leaf> = Leaf | readonly PaneContent<Leaf>[]
export type PaneLeaf<Content> = Exclude<Content, readonly unknown[]>

// Effect UI builders flatten one level; app pane slots may compose several lists.
export function paneChildren<Leaf>(content: Option.Option<PaneContent<Leaf>>): readonly Leaf[] {
	return Option.match(content, {
		onNone: Array.empty<Leaf>,
		onSome: found =>
			Array.isArray<PaneContent<Leaf>>(found)
				? Array.flatMap(found, child => paneChildren<Leaf>(Option.some(child)))
				: Array.of(found)
	})
}

export type SymbolName = typeof SymbolName.Type
const SymbolName = Schema.Literals([
	'airplane.arrival',
	'airplane.departure',
	'airplane',
	'ant',
	'app',
	'arrow.clockwise',
	'arrow.up.right',
	'book.closed.fill',
	'bus',
	'chair',
	'checkmark',
	'chevron.down',
	'chevron.left',
	'chevron.right',
	'clock',
	'cpu',
	'cube.fill',
	'desktopcomputer',
	'doc.text',
	'door.left.hand.open',
	'ellipsis',
	'exclamationmark.circle',
	'exclamationmark.triangle',
	'globe',
	'info.circle',
	'internaldrive',
	'ipad',
	'iphone',
	'laptopcomputer',
	'line.3.horizontal.decrease',
	'link',
	'location',
	'lock',
	'magnifyingglass',
	'mappin',
	'memorychip',
	'photo',
	'plus',
	'point.topleft.down.to.point.bottomright.curvepath',
	'rectangle.on.rectangle',
	'rectangle.portrait.and.arrow.right',
	'square.and.arrow.up',
	'terminal',
	'ticket',
	'train.side.front.car',
	'trash',
	'xmark.octagon',
	'xmark'
])

export type ToolbarMenuItemOptions = {
	checked?: boolean | undefined
	destructive?: boolean | undefined
	disabled?: boolean | undefined
	// A place the web opens in a new tab, drawn as a link so the browser can copy it, never as a command.
	href?: string | undefined
	id: string
	label: string
	symbol?: SymbolName | undefined
}

export type ToolbarActionOptions = {
	disabled?: boolean | undefined
	// A place the web opens in a new tab, drawn as a link so the browser can copy it, never as a command.
	href?: string | undefined
	id: string
	label: string
	menu?: readonly ToolbarMenuItemOptions[] | undefined
	nativeSymbol?: SFSymbol | undefined
	placement?: 'primaryAction' | undefined
	symbol?: SymbolName | undefined
}

export type ToolbarOptions = {
	actions: readonly ToolbarActionOptions[]
	choose: View.Part<string, [event: string, id: (payload: unknown) => Selection['id']]>
}

type CommandIds = typeof CommandIds.Type
// Narrow toolbars fold menus together. Both platforms must dispatch every command to exactly one owner.
const CommandIds = Schema.Array(Schema.NonEmptyString).check(Schema.isUnique())
export function checkedActions<A extends ToolbarActionOptions>(actions: readonly A[]) {
	CommandIds.make(Array.map(actions, item => item.id))
	CommandIds.make(
		Array.flatMap(actions, action =>
			action.menu === undefined ? [action.id] : Array.map(action.menu, item => item.id)
		)
	)
	return actions
}

// Who may sign out: the GitHub name signed in, or `true` for a saved session whose name is not read yet.
export type SignOutAccount = typeof SignOutAccount.Type
export const SignOutAccount = Schema.Union([Schema.String, Schema.Literal(true)])

// Every app's account menu in its list toolbar: the name signed in, when known, and Sign out; none for an account that cannot end its session.
export function accountMenu(options: {
	readonly account: Option.Option<SignOutAccount>
	readonly app: string
	readonly pending: boolean
}) {
	return Option.match(options.account, {
		onNone: Array.empty<ToolbarActionOptions>,
		onSome: signedIn => [
			{
				id: 'options',
				label: `${options.app} controls`,
				menu: [
					...(Predicate.isString(signedIn) ? [{disabled: true, id: 'account', label: `@${signedIn}`}] : []),
					{disabled: options.pending, id: 'sign-out', label: 'Sign out', symbol: 'rectangle.portrait.and.arrow.right'}
				],
				symbol: 'ellipsis'
			} satisfies ToolbarActionOptions
		]
	})
}

// A toolbar whose 'sign-out' choice reaches only the shell's `pressWhen`; every other choice reaches the screen's `choose`.
export function signOutChoice(
	choose: ToolbarOptions['choose'],
	pressWhen: View.Part<string, [event: string, matches: (payload: unknown) => boolean]>
) {
	return ((el, event, idOf) =>
		pressWhen(
			choose(el, event, payload => Option.filter(idOf(payload), id => id !== 'sign-out')),
			event,
			payload => Option.contains(idOf(payload), 'sign-out')
		)) satisfies ToolbarOptions['choose']
}

// A toolbar choice as the screen's message, its id already one the screen's `id` schema names; any other choice is dropped.
export function chooseToolbar<M, Id>(
	id: Schema.Codec<Id, string>,
	// oxlint-disable-next-line @deslop/lint/absence-is-option -- an effect/ui event handler drops the event when it answers undefined, so a rejected choice answers that.
	message: (input: {id: Id}) => NoInfer<M> | undefined
) {
	return (el: View.ContainerBuilder<M>, event: string, identify: Parameters<ToolbarOptions['choose']>[2]) =>
		el.on(event, payload =>
			pipe(
				identify(payload),
				Option.flatMap(Schema.decodeOption(id)),
				Option.map(chosen => message({id: chosen})),
				Option.getOrUndefined
			)
		)
}

type ListSelection = typeof ListSelection.Type
const ListSelection = Schema.Struct({
	selection: Schema.Union([Schema.Tuple([]), Schema.Tuple([Schema.NonEmptyString])])
})

// A native list's selection as the screen's message: a tap on a row sends what `open` makes of its id, and Back, or a second tap that leaves none, sends `back`.
export function chooseRow<M>(choice: {readonly back?: M; readonly open: (id: string) => Option.Option<M>}) {
	return (el: View.ContainerBuilder<M>, event: string) =>
		el.on(event, payload => {
			if (!Schema.is(ListSelection)(payload)) return undefined
			if (Array.isReadonlyArrayEmpty(payload.selection)) return choice.back
			return Option.getOrUndefined(choice.open(payload.selection[0]))
		})
}
