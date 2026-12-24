import {Array, Effect, MutableRef, Option, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'

// A spring that passes its end by a hair; the id tells these motions from any other.
const MOVE = {duration: 420, easing: 'linear(0, 0.35 12%, 0.75 28%, 0.97 45%, 1.02 60%, 1)', id: 'wall'} as const

// Where a part of the wall stands.
type Place = {readonly box: DOMRect; readonly node: HTMLElement}

// Every part that shows.
function placesOf(wall: HTMLElement) {
	return pipe(
		Array.fromIterable(wall.children),
		Array.filter(node => node instanceof HTMLElement),
		Array.map(node => ({box: node.getBoundingClientRect(), node})),
		Array.filter(place => place.box.width > 0)
	)
}

function placeOf(places: readonly Place[], kind: string) {
	return Array.findFirst(places, place => place.node.matches(kind))
}

// What closed is off the wall already, so a picture of it leaves over the page, where nothing can press it, and fades as it gets there.
function leave(place: Place, frames: Keyframe[]) {
	const picture = document.importNode(place.node, true)
	picture.inert = true
	picture.removeAttribute('data-opened')
	picture.style.position = 'fixed'
	picture.style.inset = `${place.box.y}px auto auto ${place.box.x}px`
	picture.style.width = `${place.box.width}px`
	picture.style.height = `${place.box.height}px`
	document.body.append(picture)
	picture.animate(frames, MOVE)
	picture.animate({opacity: [1, 1, 0]}, MOVE).addEventListener('finish', () => {
		picture.remove()
	})
}

// Moves the wall from where everything stood `before` to where the page has it now.
function move(wall: HTMLElement, before: readonly Place[]) {
	const wasOpen = placeOf(before, '[data-opened]')
	const isOpen = Option.fromNullishOr(wall.querySelector<HTMLElement>(':scope > [data-opened]'))
	// What a tile holds takes its place.
	if (Option.getOrUndefined(wasOpen)?.node.dataset['on'] === Option.getOrUndefined(isOpen)?.dataset['on']) return
	for (const running of wall.getAnimations({subtree: true})) if (running.id === MOVE.id) running.cancel()
	const now = placesOf(wall)
	for (const moved of Array.map(before, from => ({
		from: from.box,
		node: from.node,
		to: from.node.getBoundingClientRect()
	}))) {
		const x = moved.from.x + moved.from.width / 2 - moved.to.x - moved.to.width / 2
		const y = moved.from.y + moved.from.height / 2 - moved.to.y - moved.to.height / 2
		if (moved.to.width > 0 && Math.hypot(x, y) >= 1) {
			moved.node.animate([{translate: `${x}px ${y}px`}, {translate: '0 0'}], MOVE)
		}
	}
	// How an opened tile arrives: out of its own, or, over a scrim, as a sheet from under the page.
	function arrival(opened: Place, shown: readonly Place[], tiles: readonly Place[]) {
		return pipe(
			placeOf(tiles, `[data-tile="${CSS.escape(opened.node.dataset['on'] ?? '')}"]`),
			Option.filter(() => Option.isNone(placeOf(shown, '.ui-wall-scrim'))),
			Option.match({
				onNone: () => [{translate: '0 100%'}, {translate: '0 0'}],
				onSome: from => [
					{
						clipPath: `inset(0 ${opened.box.width - from.box.width}px ${opened.box.height - from.box.height}px 0 round 24px)`,
						translate: `${from.box.x - opened.box.x}px ${from.box.y - opened.box.y}px`
					},
					{clipPath: 'inset(0 round 24px)', translate: '0 0'}
				]
			})
		)
	}
	Option.match(placeOf(now, '[data-opened]'), {
		onNone: () => {
			for (const scrim of Option.toArray(placeOf(before, '.ui-wall-scrim'))) leave(scrim, [])
			for (const closed of Option.toArray(wasOpen)) leave(closed, Array.reverse(arrival(closed, before, now)))
		},
		onSome: opened => {
			for (const scrim of Option.toArray(placeOf(now, '.ui-wall-scrim'))) scrim.node.animate({opacity: [0, 1]}, MOVE)
			opened.node.animate(arrival(opened, now, before), MOVE)
		}
	})
}

// A wall's tiles travel to where they stand: the opened one grows out of its own and shrinks back to it, the rest move over, and on a phone a sheet slides over them all. The page itself changes at once, so a press shows right away and one that comes while they travel lands.
export const MoveTiles = Mount.make('DeslopMoveTiles', {}, (wall: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				const still = matchMedia('(prefers-reduced-motion: reduce)')
				const before = MutableRef.make(placesOf(wall))
				const changed = MutableRef.make(false)
				// A press or Back comes before the page changes.
				function look() {
					MutableRef.set(before, placesOf(wall))
				}
				// The second click of a double one is not meant for what the first put under it.
				function press(event: MouseEvent) {
					if (event.detail > 1 && MutableRef.get(changed)) {
						event.stopPropagation()
						return
					}
					MutableRef.set(changed, false)
					look()
				}
				const changes = new MutationObserver(() => {
					MutableRef.set(changed, true)
					if (!still.matches) move(wall, MutableRef.get(before))
				})
				addEventListener('click', press, {capture: true})
				addEventListener('popstate', look, {capture: true})
				changes.observe(wall, {childList: true})
				return () => {
					removeEventListener('click', press, {capture: true})
					removeEventListener('popstate', look, {capture: true})
					changes.disconnect()
				}
			}),
			() => Effect.never,
			Effect.sync
		),
		Component.noop
	)
)
