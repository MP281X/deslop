import {Effect, Layer, Option, Predicate, Schema, Stream} from 'effect'

import {Atom, AtomRegistry} from 'effect/reactivity'

import {keepReading, turnPage} from '@deslop/components/web/layout'
import {showPublicWeb} from '@deslop/components/web/page'
import {layerWebTelemetry} from '@deslop/runtime/web/telemetry'

import {Commits} from '#commits/shared.ts'
import {beacon} from '#presence/screen.ts'

const ServedState = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))

const main = document.querySelector('main')
if (document.activeElement === document.body) main?.focus({focusVisible: false, preventScroll: true})
// Browsers restore the window, but not always the reader inside it.
function remember() {
	if (history.state !== main?.scrollTop) history.replaceState(main?.scrollTop, '')
}
if (Predicate.isNotNull(main)) {
	keepReading(main)
	addEventListener('keydown', event => {
		if (
			!event.defaultPrevented &&
			document.activeElement?.matches('footer *') === true &&
			Option.isSome(turnPage(event, main))
		) {
			event.preventDefault()
		}
	})
}
main?.addEventListener('scrollend', remember)
main?.addEventListener('click', remember)
if (Predicate.isNumber(history.state)) main?.scrollTo(0, history.state)

Layer.unwrap(
	Effect.gen(function* () {
		if (Predicate.isNotNull(main) && !Predicate.hasProperty(document, 'onscrollend')) {
			yield* Stream.fromEventListener(main, 'scroll').pipe(
				Stream.debounce('100 millis'),
				Stream.runForEach(() => Effect.sync(remember)),
				Effect.forkScoped
			)
		}
		const root = document.getElementById('root')
		if (Predicate.isNull(root)) {
			return beacon.pipe(Stream.runDrain, Layer.effectDiscard, Layer.provide(AtomRegistry.layer))
		}
		const profile = yield* Effect.promise(() => import('#presence/view.ts'))
		Atom.runtime.addGlobalLayer(layerWebTelemetry('@deslop/portfolio'))
		const commits = Option.getOrElse(
			Schema.decodeOption(Commits)(document.querySelector('#portfolio-commits')?.textContent ?? ''),
			() => []
		)
		const state = Schema.decodeOption(ServedState)(document.querySelector('#portfolio-state')?.textContent ?? '')
		return showPublicWeb(elements => profile.ProfilePage(elements, commits), root, state)
	})
).pipe(Layer.launch, Effect.runFork)
