import {Effect, Layer} from 'effect'

// A picture is seen once it is whole. One that takes another source keeps what it shows until that is there or failed, which only a look before each frame tells in time: a browser may draw its broken mark first and send `error` after.
function settle(image: HTMLImageElement) {
	if (image.complete) image.toggleAttribute('data-drawn', image.naturalWidth > 0)
	else if (image.isConnected && image.matches('[data-drawn]')) requestAnimationFrame(() => settle(image))
}

function onSettled(event: Event) {
	if (event.target instanceof HTMLImageElement) settle(event.target)
}

// Keeps the browser's broken mark out of every app: styles hide each picture in `root` that has not drawn.
export function layerPictures(root: HTMLElement) {
	return Layer.effectDiscard(
		Effect.gen(function* () {
			const signal = yield* Effect.abortSignal
			// One the browser still has is whole as it is added, before its `load`.
			function settleNew() {
				for (const image of root.querySelectorAll<HTMLImageElement>('img:not([data-drawn])')) settle(image)
			}
			const added = new MutationObserver(changes => {
				settleNew()
				for (const change of changes) if (change.target instanceof HTMLImageElement) settle(change.target)
			})
			added.observe(root, {attributeFilter: ['sizes', 'src', 'srcset'], childList: true, subtree: true})
			signal.addEventListener('abort', () => {
				added.disconnect()
			})
			settleNew()
			root.addEventListener('load', onSettled, {capture: true, signal})
			root.addEventListener('error', onSettled, {capture: true, signal})
		})
	)
}
