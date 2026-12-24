import {Native} from '@effect/ui-native'

import {Array, Function, Match, Option, Predicate, Record, Schema, String, Struct, Tuple, pipe} from 'effect'

// oxlint-disable-next-line eslint/no-restricted-imports -- the adapter names the Expo UI release it needs
import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import type {Modifier} from './modifiers.ts'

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

export type Events = NonNullable<Native.ViewKind['events']>
export type ExpoViewOptions = {readonly events?: Events; readonly props?: NonNullable<Native.ViewKind['props']>}

// Each event a view tells, by the name Effect hears it under; Swift calls `opened` `onOpened`.
export function heard(...names: readonly string[]): Events {
	return Record.fromIterableWith(names, name =>
		Tuple.make(`top${String.capitalize(name)}`, ((node, payload: unknown, host) =>
			host.fire(node, name, payload)) satisfies Events[string])
	)
}

// What a prop a view does not name carries to Swift: plain data, so an Option, a Schema or a function does not compile.
export type PropValueEncoded = Schema.Json | undefined

// A SwiftUI view's own props with their types, its modifiers, and plain data under any other name.
export type SwiftUIPropsEncoded<Known extends object> = Known & {
	readonly modifiers?: readonly Modifier[] | undefined
} & Readonly<Record<string, PropValueEncoded>>

// Expo registers each view once per app context, under a name suffixed with that context's identifier.
const suffix = Option.match(Option.fromUndefinedOr(expo.__expo_app_identifier__), {
	onNone: Function.constant(''),
	onSome: identifier => `_${identifier}`
})

// Each modifier was checked where its case constructor built it, so a render only reshapes it.
function isModifiers(value: unknown): value is readonly Modifier[] {
	return Array.isArray(value) && Array.every(value, modifier => Predicate.hasProperty(modifier, '_tag'))
}

// Expo UI takes a fill as `{type, color}`. Build the matcher once, not once per modifier in every row.
const styleFields = pipe(
	Match.type<Modifier>(),
	Match.tag('tint', tinted => ({tint: {color: tinted.tint, type: 'color'}})),
	Match.tag('foregroundStyle', 'background', styled => ({style: {color: styled.style, type: 'color'}})),
	Match.orElse(Function.constUndefined)
)

// A SwiftUI view of Expo UI, our Swift module or an app's own, mounted as Expo mounts its views. Swift reads each modifier's name from `$type`, beside its parameters; a parameter left out is absent.
export function registeredView<Known extends object>(
	module: string,
	name: string,
	kind: ExpoViewOptions
): <M>() => Native.ViewElement<M, never, Record<string, unknown>, string, SwiftUIPropsEncoded<Known>> {
	if (module === 'DeslopComponents' && !Predicate.isObject(expo.modules.DeslopComponents)) {
		throw ExpoViewRegistrationError.make({message: 'DeslopComponents did not register its SwiftUI views'})
	}
	// The registered builder has no handlers until a component adds its own.
	return Function.constant(
		Native.defineView(
			() =>
				new Native.ViewElement<never, never, Record<string, unknown>, string, SwiftUIPropsEncoded<Known>>(
					`swiftUI:${name}`
				),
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

// One of Expo UI's own SwiftUI views; a name this release does not have fails at start.
export function expoView<Known extends object = object>(name: string, kind: ExpoViewOptions = {}) {
	if (!Predicate.isObject(expo.getViewConfig('ExpoUI', name))) {
		throw ExpoViewRegistrationError.make({message: `Expo UI ${expoUiPackage.version} did not register ${name}`})
	}
	return registeredView<Known>('ExpoUI', name, kind)
}
