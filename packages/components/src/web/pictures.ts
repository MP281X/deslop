import {Effect, Layer} from 'effect'

// A picture is seen once it is whole. One that takes another source keeps what it shows until that is there or failed, which only a look before each frame tells in time: a browser may draw its broken mark first and send `error` after.
function settle(image: HTMLImageElement) {
	if (image.complete) {
		image.toggleAttribute('data-drawn', image.naturalWidth > 0)
	} else if (image.isConnected && image.hasAttribute('data-drawn')) {
		// An off-screen lazy image can wait forever without a load or error event.
		if (image.loading === 'lazy' && image.naturalWidth === 0) image.removeAttribute('data-drawn')
		else requestAnimationFrame(() => settle(image))
	}
}

function onSettled(event: Event) {
	if (event.target instanceof HTMLImageElement) settle(event.target)
}

// Look only in a newly added branch, not through the whole wall on each live change.
function inserted(node: Node) {
	if (node instanceof HTMLImageElement) {
		settle(node)
	} else if (node instanceof Element) {
		for (const image of node.querySelectorAll('img')) settle(image)
	}
}

// Keeps the browser's broken mark out of every app: styles hide each picture in `root` that has not drawn.
export function layerPictures(root: HTMLElement) {
	return Layer.effectDiscard(
		Effect.gen(function* () {
			const signal = yield* Effect.abortSignal
			const added = new MutationObserver(changes => {
				for (const change of changes) {
					if (change.target instanceof HTMLImageElement) settle(change.target)
					for (const node of change.addedNodes) inserted(node)
				}
			})
			added.observe(root, {attributeFilter: ['sizes', 'src', 'srcset'], childList: true, subtree: true})
			signal.addEventListener('abort', () => {
				added.disconnect()
			})
			inserted(root)
			root.addEventListener('load', onSettled, {capture: true, signal})
			root.addEventListener('error', onSettled, {capture: true, signal})
		})
	)
}
