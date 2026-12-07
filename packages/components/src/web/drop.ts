import {Array, Effect, MutableRef, Option, Queue, Stream, String, pipe} from 'effect'

import {FONT} from './style.ts'

import {colors} from '#src/shared/styles.ts'

const URI = 'text/uri-list'
const TEXT = 'text/plain'

function isLink(text: string) {
	return Option.isSome(String.match(text, /^https?:\/\/[^\s]+$/iu))
}

function transfer(event: DragEvent) {
	if (
		event.dataTransfer === null ||
		!Array.some(event.dataTransfer.types, type => type === 'Files' || type === URI || type === TEXT)
	) {
		return undefined
	}
	event.preventDefault()
	return event.dataTransfer
}

// Catch the browser's default navigation even over a sheet or a signed-out page.
export function dropTarget(label: string, accent: string, options: {available: boolean}) {
	function over(event: DragEvent) {
		const payload = transfer(event)
		if (payload === undefined) return
		payload.dropEffect = options.available ? ('copy' as const) : ('none' as const)
	}

	return Stream.callback<File | string>(queue =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const target = document.createElement('div')
				target.popover = 'manual'
				target.setAttribute('role', 'status')
				target.style.cssText = `background-color:${colors.glass};border:2px dashed ${accent};border-radius:24px;
			box-sizing:border-box;color:${colors.ink};font:600 17px/1.35 ${FONT};height:auto;
			inset:12px;margin:0;padding:24px;place-items:center;pointer-events:none;text-align:center;width:auto`
				target.textContent = label
				document.body.append(target)
				const depth = MutableRef.make(0)

				function clear() {
					MutableRef.set(depth, 0)
					target.style.removeProperty('display')
					target.hidePopover()
				}

				function enter(event: DragEvent) {
					if (transfer(event) === undefined) return
					MutableRef.increment(depth)
					if (!options.available || target.matches(':popover-open')) return
					target.showPopover()
					target.style.display = 'grid'
				}

				function leave() {
					if (MutableRef.decrementAndGet(depth) <= 0) clear()
				}

				function drop(event: DragEvent) {
					clear()
					const payload = transfer(event)
					if (!options.available || payload === undefined) return

					const file = payload.files.item(0)
					if (file !== null) {
						Queue.offerUnsafe(queue, file)
						return
					}
					const input = pipe(
						payload.getData(URI),
						String.split(/\r?\n/u),
						Array.map(String.trim),
						Array.findFirst(isLink),
						Option.orElse(() => Option.liftPredicate(String.trim(payload.getData(TEXT)), isLink)),
						Option.getOrUndefined
					)

					if (input !== undefined) Queue.offerUnsafe(queue, input)
				}

				addEventListener('dragenter', enter, true)
				addEventListener('dragover', over, true)
				addEventListener('dragleave', leave, true)
				addEventListener('dragend', clear, true)
				addEventListener('blur', clear)
				addEventListener('drop', drop, true)
				return () => {
					removeEventListener('dragenter', enter, true)
					removeEventListener('dragover', over, true)
					removeEventListener('dragleave', leave, true)
					removeEventListener('dragend', clear, true)
					removeEventListener('blur', clear)
					removeEventListener('drop', drop, true)
					target.remove()
				}
			}),
			unwatch => Effect.sync(unwatch)
		)
	)
}
