import {Native} from '@effect/ui-native'

import {Array, Function, Match, Option, Predicate, Record, Schema, Struct, pipe} from 'effect'

// oxlint-disable-next-line eslint/no-restricted-imports -- the adapter names the Expo UI release it needs
import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import type {Modifier} from './modifiers.ts'
import {nativeEdit} from './search-binding.ts'

// The only module that knows Expo UI: it finds the views Expo and our Swift modules registered, and hands Swift each modifier as Expo encodes it.

declare const expo: {
	readonly __expo_app_identifier__?: string
	readonly getViewConfig: (module: string, view: string) => unknown
	readonly modules: {readonly DeslopComponents: unknown}
}

class ExpoViewRegistrationError extends Schema.TaggedError<
	ExpoViewRegistrationError,
	{readonly brand: unique symbol}
>()('ExpoViewRegistrationError', {message: Schema.String}) {}

export type SearchEdit = typeof SearchEdit.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- Schema.is guards the host's plain event payload, which a class would never match
export const SearchEdit = Schema.Struct({searchable: Schema.Struct({text: Schema.String})})
export type ScopeChoice = typeof ScopeChoice.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- Schema.is guards the host's plain event payload, which a class would never match
export const ScopeChoice = Schema.Struct({searchScope: Schema.Struct({scope: Schema.String})})

export type Events = NonNullable<Native.ViewKind['events']>
export type ExpoViewOptions = {
	readonly events?: Events
	readonly name?: string
	readonly props?: NonNullable<Native.ViewKind['props']>
}

// Expo registers each view once per app context, under a name suffixed with that context's identifier.
const suffix = Option.match(Option.fromUndefinedOr(expo.__expo_app_identifier__), {
	onNone: Function.constant(''),
	onSome: identifier => `_${identifier}`
})

// Each modifier was checked where its case constructor built it, so a render only reshapes it.
function isModifiers(value: unknown): value is readonly Modifier[] {
	return Array.isArray(value) && Array.every(value, modifier => Predicate.hasProperty(modifier, '_tag'))
}

// Expo UI takes a fill as `{type, color}` or `{type, hierarchical}`.
function expoStyle(style: Extract<Modifier, {readonly _tag: 'tint'}>['tint']) {
	if (Predicate.hasProperty(style, 'hierarchical')) return {hierarchical: style.hierarchical, type: 'hierarchical'}
	return {color: style, type: 'color'}
}

// Build the matcher once, not once per modifier in every row.
const styleFields = pipe(
	Match.type<Modifier>(),
	Match.tag('border', bordered => ({content: expoStyle(bordered.content)})),
	Match.tag('tint', tinted => ({tint: expoStyle(tinted.tint)})),
	Match.tag('foregroundStyle', 'background', styled => ({style: expoStyle(styled.style)})),
	Match.orElse(Function.constUndefined)
)

// A SwiftUI view of Expo UI, our Swift module or an app's own, mounted as Expo mounts its views. Swift reads each modifier's name from `$type`, beside its parameters; a parameter left out is absent.
export function registeredView<Known extends object>(
	module: string,
	name: string,
	kind: ExpoViewOptions
): <M>() => Native.ViewElement<M, never, Record<string, unknown>, string, Known> {
	if (module === 'DeslopComponents' && !Predicate.isObject(expo.modules.DeslopComponents)) {
		throw ExpoViewRegistrationError.make({message: 'DeslopComponents did not register its SwiftUI views'})
	}
	// The registered builder has no handlers until a component adds its own.
	return Function.constant(
		Native.defineView(
			() => new Native.ViewElement<never, never, Record<string, unknown>, string, Known>(`swiftUI:${name}`),
			{
				events: kind.events,
				props: {
					...kind.props,
					modifiers: (node, value, host) =>
						host.set(
							node,
							'modifiers',
							Array.map(isModifiers(value) ? value : Array.empty(), modifier => ({
								...pipe(
									modifier,
									Struct.omit(['_tag']),
									Record.map(field => (Option.isOption(field) ? Option.getOrUndefined(field) : field))
								),
								// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- this adapter is where a Modifier becomes Expo UI's wire record
								$type: modifier._tag,
								...styleFields(modifier)
							}))
						)
				},
				viewName: `ViewManagerAdapter_${module}_${name}${suffix}`
			}
		)
	)
}

const contentEvents: Events = {
	topGlobalEvent: (node, payload: unknown, host) => host.fire(node, 'globalEvent', payload)
}

// Each Deslop view's Expo UI name, and how its native events reach Effect: a press as `press` and `buttonPress`, an edit as `textChange`, a search as `searchText` and `searchScope`.
export type ExpoView = typeof ExpoView.Type
export const ExpoView = Schema.Literals([
	'Alert',
	'Button',
	'Column',
	'Confirmation',
	'ContextMenu',
	'Field',
	'Group',
	'Host',
	'Image',
	'Labeled',
	'List',
	'Menu',
	'Navigation',
	'Overlay',
	'Picker',
	'Progress',
	'RNHost',
	'Scroll',
	'Section',
	'SecureField',
	'Sheet',
	'Slot',
	'Spacer',
	'Stack',
	'Swipe',
	'Tab',
	'Tabs',
	'Text',
	'Toggle',
	'Toolbar',
	'Unavailable'
])

// A field reports each edit as `textChange`, after noting it so the screen's echo of it does not overwrite newer typing.
const fieldEvents: Events = {
	...contentEvents,
	topTextChange: (node, payload: unknown, host) => {
		if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) {
			nativeEdit(node, payload.value)
		}
		host.fire(node, 'textChange', payload)
	}
}

const EXPO_VIEWS = {
	Alert: {name: 'AlertView'},
	Button: {
		events: {
			topButtonPress: (node, payload, host) => {
				host.fire(node, 'press', payload)
				host.fire(node, 'buttonPress', payload)
			}
		},
		name: 'Button',
		props: {buttonRole: (node, value, host) => host.set(node, 'role', value)}
	},
	Column: {events: contentEvents, name: 'VStackView'},
	// A tap outside the dialog closes it, which Effect hears as `isPresentedChange`.
	Confirmation: {
		events: {topIsPresentedChange: (node, payload, host) => host.fire(node, 'isPresentedChange', payload)},
		name: 'ConfirmationDialogView'
	},
	ContextMenu: {name: 'ContextMenu'},
	Field: {events: fieldEvents, name: 'TextFieldView'},
	Group: {events: contentEvents, name: 'GroupView'},
	Host: {name: 'HostView'},
	Image: {name: 'ImageView'},
	Labeled: {name: 'LabeledContentView'},
	List: {
		events: {
			topGlobalEvent: (node, payload: unknown, host) => {
				if (Schema.is(SearchEdit)(payload)) {
					nativeEdit(node, payload.searchable.text)
					host.fire(node, 'searchText', {value: payload.searchable.text})
				} else if (Schema.is(ScopeChoice)(payload)) {
					host.fire(node, 'searchScope', {value: payload.searchScope.scope})
				} else {
					host.fire(node, 'globalEvent', payload)
				}
			},
			topSelectionChange: (node, payload, host) => host.fire(node, 'selectionChange', payload)
		},
		name: 'ListView'
	},
	Menu: {name: 'MenuView'},
	Navigation: {
		events: {topPathChange: (node, payload: unknown, host) => host.fire(node, 'pathChange', payload)},
		name: 'NavigationStackView'
	},
	Overlay: {name: 'ZStackView'},
	Picker: {
		events: {topSelectionChange: (node, payload, host) => host.fire(node, 'selectionChange', payload)},
		name: 'PickerView'
	},
	Progress: {name: 'ProgressView'},
	RNHost: {name: 'RNHostView'},
	Scroll: {events: contentEvents, name: 'ScrollViewComponent'},
	Section: {name: 'SectionView'},
	// The system's secure field: it draws dots and tells accessibility no characters, as a password field does.
	SecureField: {events: fieldEvents, name: 'SecureFieldView'},
	Sheet: {name: 'BottomSheetView'},
	Slot: {name: 'SlotView'},
	Spacer: {name: 'SpacerView'},
	Stack: {name: 'HStackView'},
	Swipe: {name: 'SwipeActionsView'},
	Tab: {name: 'Tab'},
	Tabs: {name: 'TabView'},
	Text: {name: 'TextView'},
	Toggle: {
		events: {topIsOnChange: (node, payload, host) => host.fire(node, 'isOnChange', payload)},
		name: 'ToggleView'
	},
	Toolbar: {name: 'ToolbarView'},
	Unavailable: {name: 'ContentUnavailableView'}
} satisfies Record<ExpoView, ExpoViewOptions & {readonly name: string}>

// One of Expo UI's SwiftUI views by its Deslop name.
export function expoView<Known extends object>(view: ExpoView) {
	const found: ExpoViewOptions & {readonly name: string} = EXPO_VIEWS[view]
	if (!Predicate.isObject(expo.getViewConfig('ExpoUI', found.name))) {
		throw ExpoViewRegistrationError.make({message: `Expo UI ${expoUiPackage.version} did not register ${found.name}`})
	}
	return registeredView<Known>('ExpoUI', found.name, found)
}
