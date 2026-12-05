import type {Native} from '@effect/ui-native'

import {Effect, Function, Schema} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import type {Absent} from '#src/shared/model.ts'

export type PullRefresh = {press: View.Part<string, [event: string]>; refreshing: boolean}

// A pull on a live list asks the shell to read its data again; the system spinner holds until the shell has it.
export function pulling(press: PullRefresh['press'], busy: boolean) {
	const pull = {press, refreshing: busy}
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
export function refreshing<M, R>(
	h: Native.H<M>,
	options: PullRefresh | Absent,
	draw: (bind?: View.Part<string, []>) => Native.ViewElement<M, R>
) {
	if (options === undefined) return draw()
	return RefreshModel(h, {view: state => draw(el => state.watch(options.press(el, 'refresh'), options.refreshing))})
}
