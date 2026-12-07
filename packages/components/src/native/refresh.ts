import type {Native} from '@effect/ui-native'

import {Array, Effect, Function, Option, Schema} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import type {ExpoUi} from './expo-ui.ts'
import {keptScroll} from './grouped.ts'
import type {Modifier} from './host.ts'
import type {NativeField} from './search-binding.ts'

import {paneChildren} from '#src/shared/model.ts'
import type {Press} from '#src/shared/model.ts'

export type PullRefresh = {press: View.Part<string, [event: string]>; refreshing: boolean}

// A pull on a live list asks the shell to read its data again; the system spinner holds until the shell has it.
export function pulling(press: PullRefresh['press'], options: {busy: boolean}) {
	const pull = {press, refreshing: options.busy}
	return {detail: pull, list: pull}
}

declare const expo: {readonly modules: {readonly ExpoUI: {readonly completeRefresh: (id: string) => PromiseLike<void>}}}

type Refresh = typeof Refresh.Type
const Refresh = Schema.Struct({refreshable: Schema.Struct({id: Schema.String})})
const Message = UiSchema.TaggedEnum({Pulled: {id: Schema.String}})
const Complete = Mount.make('CompleteNativeRefresh', {args: {id: Schema.String}}, (_node: unknown, input) =>
	Effect.as(
		Effect.promise(() => expo.modules.ExpoUI.completeRefresh(input.id)),
		Component.noop
	)
)

const RefreshModel = Component.define({
	message: Message,
	model: Schema.String,
	name: 'NativeRefresh',
	restore: false
}).make({
	init: Function.constant(''),
	parts: (p, id) => ({
		watch: p.part((el, busy: boolean) => {
			const watched = el.on('globalEvent', event => {
				if (Schema.is(Refresh)(event)) return Message.Pulled({id: event.refreshable.id})
				return undefined
			})
			if (busy || id === '') return watched
			return watched.onMount(Complete({id}))
		})
	}),
	update: {Pulled: ($, input) => $.set(input.id)}
})

// The caller's refresh is the source of truth for the lifetime of the system spinner.
export function refreshing<M, R, Props extends object>(
	h: Native.H<M>,
	options: Option.Option<PullRefresh>,
	draw: (bind: Option.Option<View.Part<string, []>>) => Native.ViewElement<M, R, Record<string, unknown>, string, Props>
) {
	return Option.match(options, {
		onNone: () => draw(Option.none()),
		onSome: pull =>
			RefreshModel(h, {view: state => draw(Option.some(el => state.watch(pull.press(el, 'refresh'), pull.refreshing)))})
	})
}

// A live list that a pull refreshes, searched by its field if it has one.
export function pulledList<M>(
	h: Native.H<M>,
	ui: ExpoUi,
	options: {
		children: Native.NoTextInput<M>
		key: string
		modifiers: readonly Modifier[]
		press: PullRefresh['press']
		pulling: boolean
		// A tap's request to scroll a section to the top.
		reveal?: Parameters<typeof keptScroll>[1]['reveal']
		search?: {field: Parameters<Parameters<typeof NativeField>[1]['view']>[0]; input: Press; value: string}
		selection?: readonly string[]
	}
) {
	return refreshing(h, Option.some(pulling(options.press, {busy: options.pulling}).list), bind => {
		const list = ui
			.List<M>()
			.key(options.key)
			.prop('selection', options.selection)
			.prop('modifiers', [
				...options.modifiers,
				keptScroll(options.key, {reveal: options.reveal}),
				// Rows come and go with the system's animation.
				{
					$type: 'animation',
					animatedValue: paneChildren(Option.some(options.children)).length,
					animation: {type: 'default'}
				},
				...(Option.isNone(bind) ? Array.empty() : [{$type: 'refreshable'}])
			])
		const searched = Option.match(Option.fromUndefinedOr(options.search), {
			onNone: () => list,
			onSome: search => search.field.bind(search.input(list, 'searchInput'), search.value)
		})
		return Option.match(bind, {onNone: () => searched, onSome: part => part(searched)}).children(options.children)
	})
}
