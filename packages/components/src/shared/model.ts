import {Array, Effect, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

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
	// Drawn before the word on both platforms: no action shows a word alone.
	symbol: SymbolName
}

// A key a constructor may leave out, absent unless given.
function optional<S extends Schema.Top>(schema: S) {
	return Schema.OptionFromOptionalKey(schema).pipe(Schema.withConstructorDefault(Effect.succeedNone))
}

export type Flag = typeof Flag.Type
// A flag a constructor may leave out, off unless given.
export const Flag = Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false)))

export type Toolbar = typeof Toolbar.Type
export const Toolbar = Schema.declare(
	(input): input is ToolbarOptions => Predicate.hasProperty(input, 'actions') && Predicate.hasProperty(input, 'choose')
)

// What a sheet is for; build one with `SheetKind.cases.<tag>.make`.
export type SheetKind = typeof SheetKind.Type
export const SheetKind = Schema.TaggedUnion({
	// As tall as what it shows, with nothing to submit. One that grows at its end, such as logs, opens at its `anchor` and follows what arrives; `large` lets it expand to full height.
	Content: {anchor: optional(Schema.Literal('bottom')), large: Flag},
	// A form in the system's medium and large heights: its ✓ in the bar submits and, while `pending`, waits there as a spinner, while ✕ and the swipe still close the sheet.
	Form: {pending: Schema.Boolean, toolbar: Toolbar}
})

export type SheetOptions<Content> = {
	body: Content | PaneContent<PaneLeaf<Content>>
	dismiss: Selection['back']
	kind: SheetKind
	label: string
	open: boolean
}

// A failure the iPhone shows as the system's alert, titled by `label`, never as a sheet.
export type FailureAlertOptions = {dismiss: Selection['back']; failure: FailureOptions; label: string}

// The shell's account as every screen draws it: who is signed in, how to sign out and why the last one failed.
export type AccountSignOut = {
	readonly account: Option.Option<SignedIn>
	readonly acknowledge: Press
	readonly canEndRefusedSession: boolean
	readonly pending: boolean
	readonly press: Press
	readonly problem: Option.Option<string>
}

// Why an action failed, in one line unless its title says it, and the way to ask again when asking can help.
export type FailureOptions = {cause?: string | undefined; retry?: Press | undefined}

// What is asked before something goes for good, as the iPhone's system alert and the web's dialog: the question, the word that does it, and the presses that do it or leave it.
export type QuestionOptions = QuestionPresses & {
	readonly act: {readonly label: string; readonly symbol: SymbolName}
	readonly title: string
}

export type QuestionPresses = {readonly confirm: Press; readonly dismiss: Press}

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
export const SymbolName = Schema.Literals([
	'airplane',
	'airplane.arrival',
	'ant',
	'app',
	'arrow.clockwise',
	'arrow.down.circle',
	'arrow.up.right',
	'book.closed.fill',
	'bus',
	'calendar',
	'checkmark',
	'checkmark.circle',
	'chevron.down',
	'chevron.left',
	'chevron.left.forwardslash.chevron.right',
	'chevron.right',
	'chevron.up',
	'clock',
	'cpu',
	'cube',
	'cursorarrow',
	'desktopcomputer',
	'display',
	'doc.text',
	'ellipsis',
	'envelope',
	'exclamationmark.circle',
	'exclamationmark.triangle',
	'eye',
	'globe',
	'hourglass',
	'info.circle',
	'iphone',
	'key',
	'keyboard',
	'laptopcomputer',
	'link',
	'list.bullet',
	'location',
	'lock',
	'magnifyingglass',
	'person.badge.minus',
	'person.crop.circle',
	'phone',
	'photo',
	'plus',
	'point.topleft.down.to.point.bottomright.curvepath',
	'printer',
	'questionmark.folder',
	'rectangle.on.rectangle',
	'rectangle.portrait.and.arrow.right',
	'scroll',
	'server.rack',
	'sparkles',
	'square.and.arrow.up',
	'square.grid.2x2',
	'square.stack.3d.up',
	'stop',
	'tag',
	'terminal',
	'ticket',
	'tram.fill',
	'trash',
	'waveform.path.ecg',
	'wifi.slash',
	'xmark',
	'xmark.octagon'
])

const ControlFields = {
	disabled: Flag,
	// oxlint-disable-next-line @deslop/lint/typed-id -- each screen names its own commands, and its `choose` decodes the id it receives into its own schema.
	id: Schema.NonEmptyString,
	// What the iPhone shows and VoiceOver reads.
	label: Schema.String,
	// The iPhone's symbol, where SF Symbols has a closer one than the web's set.
	nativeSymbol: optional(Schema.declare((input): input is SFSymbol => Predicate.isString(input))),
	symbol: optional(SymbolName),
	// What the web shows instead, where its header names the control otherwise, when space is tight.
	webLabel: optional(Schema.String)
}

// A toolbar's own control may lead it: the iPhone places it as the primary action, and the web shows its label beside its symbol.
const Lead = {primary: Flag}

export type Choice = typeof Choice.Type
// One of a menu's exclusive choices, the chosen one checked.
export const Choice = Schema.TaggedStruct('Choice', {...ControlFields, checked: Schema.Boolean})

// A press the screen answers through its toolbar's `choose`; a destructive one is drawn in the error colour, for what can't be undone.
export type CommandControl = typeof CommandControl.Type
export const CommandControl = Schema.TaggedStruct('Command', {...ControlFields, ...Lead, destructive: Flag})

export type Link = typeof Link.Type
// A place the web opens in a new tab, drawn as a link so the browser can copy it. The iPhone sends its id through `choose`, and the screen opens it.
export const Link = Schema.TaggedStruct('Link', {...ControlFields, ...Lead, href: Schema.String})

export type MenuItem = typeof MenuItem.Type
export const MenuItem = Schema.Union([Choice, CommandControl, Link])

// The signed-in account as its account menu draws it: its name, and its GitHub picture where it has one.
export class Profile extends Schema.Class<Profile, {readonly brand: unique symbol}>('components/Profile')({
	avatar: Schema.Option(Schema.String),
	name: Schema.String
}) {
	// The letter drawn where there is no picture, or while it fails to load.
	static initial(this: void, profile: Profile) {
		return String.toUpperCase(String.slice(String.trim(profile.name), 0, 1))
	}
}

export type Menu = typeof Menu.Type
// A menu drawn behind its button. The web shows its note over the items, such as a booking's code.
export const Menu = Schema.TaggedStruct('Menu', {
	...ControlFields,
	...Lead,
	items: Schema.Array(MenuItem),
	note: optional(Schema.String)
})

// What a toolbar, a menu or a swiped row offers; build one with `Control.cases.<tag>.make`.
export type Control = typeof Control.Type
export const Control = Schema.Union([Choice, CommandControl, Link, Menu]).pipe(Schema.toTaggedUnion('_tag'))

// What a toolbar holds itself: a command, a link or a menu of the others.
export type ToolbarAction = typeof ToolbarAction.Type
export const ToolbarAction = Schema.Union([CommandControl, Link, Menu])

export type ToolbarOptions = {
	actions: readonly ToolbarAction[]
	choose: View.Part<string, [event: string, id: (payload: unknown) => Selection['id']]>
}

export type CommandIds = typeof CommandIds.Type
// Narrow toolbars fold menus together. Both platforms must dispatch every command to exactly one owner.
export const CommandIds = Schema.Array(Schema.NonEmptyString).check(Schema.isUnique())
export function checkedActions<A extends Control>(actions: readonly A[]) {
	CommandIds.make(Array.map(actions, Struct.get('id')))
	CommandIds.make(
		Array.flatMap(actions, action =>
			Control.isAnyOf(['Menu'])(action) ? Array.map(action.items, Struct.get('id')) : [action.id]
		)
	)
	return actions
}

// Who is signed in: the account read, when it is, and whether its session can end here; a saved session can end before its account is read.
export class SignedIn extends Schema.Class<SignedIn, {readonly brand: unique symbol}>('components/SignedIn')({
	profile: Schema.Option(Profile),
	signOut: Schema.Boolean
}) {}

export function accountLabel(name: string) {
	return `@${name}`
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

// Each edit of the bottom search as the screen's message, made from the text the field holds.
export function searchEdit<M>(message: (text: string) => NoInfer<M>) {
	return (el: View.ContainerBuilder<M>, event: string) =>
		el.on(event, payload =>
			pipe(
				Schema.decodeUnknownOption(Schema.Struct({value: Schema.String}))(payload),
				Option.map(edit => message(edit.value)),
				Option.getOrUndefined
			)
		)
}

// A native list's selection as the screen's message: a tap on a row sends what `open` makes of its id, and Back, or a second tap that leaves none, sends `back`.
export function chooseRow<M>(choice: {readonly back?: M; readonly open: (id: string) => Option.Option<M>}) {
	return (el: View.ContainerBuilder<M>, event: string) =>
		el.on(event, payload => {
			if (
				!Schema.is(Schema.Struct({selection: Schema.Union([Schema.Tuple([]), Schema.Tuple([Schema.NonEmptyString])])}))(
					payload
				)
			) {
				return undefined
			}
			if (Array.isReadonlyArrayEmpty(payload.selection)) return choice.back
			return Option.getOrUndefined(choice.open(payload.selection[0]))
		})
}

// The pictures a native list has on screen and the app has not fetched yet, by the names its marks give them, as the screen's message.
export function wantPictures<M>(message: (keys: readonly string[]) => NoInfer<M>) {
	return (el: View.ContainerBuilder<M>, event: string) =>
		el.on(event, payload =>
			pipe(
				Schema.decodeUnknownOption(Schema.Struct({keys: Schema.Array(Schema.String)}))(payload),
				Option.map(asked => message(asked.keys)),
				Option.getOrUndefined
			)
		)
}

// A picture of a native list that would not load, as the screen's message, if it has one: the row it stands for, and the name it was wanted by, else where it is.
export function lostPicture<M>(
	message: (lost: {readonly id: string; readonly picture: string}) => Option.Option<NoInfer<M>>
) {
	return (el: View.ContainerBuilder<M>, event: string) =>
		el.on(event, payload =>
			pipe(
				// oxlint-disable-next-line @deslop/lint/typed-id -- each screen names its own rows
				Schema.decodeUnknownOption(Schema.Struct({id: Schema.String, picture: Schema.String}))(payload),
				Option.flatMap(message),
				Option.getOrUndefined
			)
		)
}
