import {Option} from 'effect'

import type {Component, View} from 'effect/ui'

// A press, or any event that says nothing but that it happened.
export function press<M, Props, V extends View.Elements>(p: Component.PartsHelper<M, Props, V>, message: NoInfer<M>) {
	return p.part((el, event: string) => el.on(event, message))
}

// A press on one thing of many, which the view names.
export function pressOn<A, M, Props, V extends View.Elements>(
	p: Component.PartsHelper<M, Props, V>,
	message: (value: A) => NoInfer<M>
) {
	return p.part((el, event: string, value: A) => el.on(event, message(value)))
}

// An event of a native view, whose payload the view reads; one it cannot read, or that means nothing here, says nothing.
export function hear<A, M, Props, V extends View.Elements>(
	p: Component.PartsHelper<M, Props, V>,
	message: (value: A) => Option.Option<NoInfer<M>>
) {
	return p.part((el, event: string, read: (payload: unknown) => Option.Option<A>) =>
		el.on(event, payload => Option.getOrUndefined(Option.flatMap(read(payload), message)))
	)
}
