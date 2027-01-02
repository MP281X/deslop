import {Array, Option, Schema, String, pipe} from 'effect'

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

// The name of a symbol SF Symbols ships, so a misspelt one does not compile; ours name the few Expo does not know yet.
export type SFSymbol = NonNullable<ImageProps['systemName']> | SymbolName

export type ButtonOptions = {
	// Drawn in the error colour, for what can't be undone.
	destructive?: boolean | undefined
	disabled?: boolean | undefined
	label: string
	press: Press
	// Drawn before the word on both platforms: no action shows a word alone.
	symbol: SymbolName
}

// A failure the iPhone shows as the system's alert, titled by `label`, never as a sheet.
export type FailureAlertOptions = {cause?: string | undefined; dismiss: Press; label: string}

// The shell's account as every screen draws it: who is signed in, how to sign out or in and why the last one failed.
export type AccountSignOut = {
	readonly account: Option.Option<SignedIn>
	readonly acknowledge: Press
	readonly pending: boolean
	readonly press: Press
	readonly problem: Option.Option<{readonly text: string; readonly title: string}>
	readonly signIn: Press
	// Whether the page stands on what the device kept until someone signs in.
	readonly signsIn: boolean
}

// What is asked before something goes for good, as the iPhone's system alert and the web's dialog: the question, the word that does it, and the presses that do it or leave it.
export type QuestionOptions = QuestionPresses & {
	readonly act: {readonly label: string; readonly symbol: SymbolName}
	readonly title: string
}

export type QuestionPresses = {readonly confirm: Press; readonly dismiss: Press}

export type PaneLeaf<Content> = Exclude<Content, readonly unknown[]>

export type SymbolName = typeof SymbolName.Type
export const SymbolName = Schema.Literals([
	'airplane',
	'airplane.arrival',
	'app',
	'arrow.clockwise',
	'arrow.up.right',
	'banknote',
	'book.closed.fill',
	'bus',
	'chart.line.uptrend.xyaxis',
	'checkmark',
	'checkmark.circle',
	'chevron.down',
	'chevron.left',
	'chevron.left.forwardslash.chevron.right',
	'chevron.right',
	'chevron.up',
	'clock',
	'clock.arrow.circlepath',
	'cpu',
	'cube',
	'cursorarrow',
	'desktopcomputer',
	'display',
	'doc.text',
	'ellipsis',
	'envelope',
	'exclamationmark.triangle',
	'eye',
	'film',
	'fork.knife',
	'gamecontroller',
	'globe',
	'heart',
	'house',
	'internaldrive',
	'iphone',
	'key',
	'laptopcomputer',
	'leaf',
	'link',
	'location',
	'lock',
	'macwindow',
	'magnifyingglass',
	'memorychip',
	'music.note',
	'paintpalette',
	'person.crop.circle',
	'phone',
	'photo',
	'photo.on.rectangle.angled',
	'photo.slash',
	'printer',
	'questionmark.folder',
	'rectangle.portrait.and.arrow.right',
	'scroll',
	'server.rack',
	'sparkles',
	'square.and.arrow.up',
	'square.grid.2x2',
	'square.stack.3d.up',
	'stop',
	'tag',
	'ticket',
	'tram.fill',
	'trash',
	'wifi.slash',
	'xmark'
])

// The signed-in account as its account menu draws it: its name, and its GitHub picture where it has one.
export class Profile extends Schema.Class<Profile, {readonly brand: unique symbol}>('components/Profile')({
	avatar: Schema.Option(Schema.String),
	name: Schema.String
}) {
	// The letter drawn where there is no picture, or while it fails to load.
	static initial(this: void, profile: Pick<Profile, 'name'>) {
		return String.toUpperCase(String.slice(String.trim(profile.name), 0, 1))
	}
}

export type ToolbarOptions = {choose: View.Part<string, [event: string, id: (payload: unknown) => Selection['id']]>}

// Who is signed in, and whether its session can end here.
export class SignedIn extends Schema.Class<SignedIn, {readonly brand: unique symbol}>('components/SignedIn')({
	profile: Profile,
	signOut: Schema.Boolean
}) {}

export function accountLabel(name: string) {
	return `@${name}`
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

// A picture of a native list that would not load, as the screen's message, if it has one: the row it stands for, where it is, and whether its host says it is gone.
export function lostPicture<M>(
	message: (lost: {readonly gone: boolean; readonly id: string; readonly picture: string}) => Option.Option<NoInfer<M>>
) {
	return (el: View.ContainerBuilder<M>, event: string) =>
		el.on(event, payload =>
			pipe(
				// oxlint-disable-next-line @deslop/lint/typed-id -- each screen names its own rows
				Schema.decodeUnknownOption(Schema.Struct({gone: Schema.Boolean, id: Schema.String, picture: Schema.String}))(
					payload
				),
				Option.flatMap(message),
				Option.getOrUndefined
			)
		)
}

// Small on a picture, such as a chapter's number, after the symbol of what kind it is.
export type TileBadgeOptions = {
	readonly label: string
	readonly symbol?: SymbolName | undefined
	// Red, such as on a save that is stuck.
	readonly tone?: 'error' | undefined
}
