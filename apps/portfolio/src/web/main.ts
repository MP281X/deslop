import {Effect, Layer, Option, Predicate, Schema, String, Stream} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {Atom, AtomRegistry} from 'effect/reactivity'

import {showPublicWeb} from '@deslop/components/web/page'
import {layerWebTelemetry} from '@deslop/runtime/web/telemetry'

import {Commits} from '#commits/shared.ts'
import {GUEST_COOKIE} from '#presence/contract.ts'
import {beacon} from '#presence/screen.ts'

const ServedState = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))

const main = document.querySelector('main')
if (document.activeElement === document.body) main?.focus({focusVisible: false, preventScroll: true})
// Browsers restore the window, but not always the reader inside it.
function remember() {
	if (history.state !== main?.scrollTop) history.replaceState(main?.scrollTop, '')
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
		// Every tab of a browser is one guest until it closes. The word opens nothing, and one that blocks cookies is a guest per connection.
		if (!String.includes(document.cookie, `${GUEST_COOKIE}=`)) {
			const guest = yield* (yield* SecureRandom.SecureRandom).uuidV4()
			// oxlint-disable-next-line unicorn/no-document-cookie -- Safari before 18.4 has no cookieStore.
			document.cookie = `${GUEST_COOKIE}=${guest}; path=/; samesite=strict; secure`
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
).pipe(Layer.provide(SecureRandom.layerWebCrypto), Layer.launch, Effect.runFork)
