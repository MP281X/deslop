import {Array, Boolean, Effect, Function, MutableRef, Option, Queue, Stream, String, pipe} from 'effect'

const URI = 'text/uri-list'
const TEXT = 'text/plain'

function isLink(text: string) {
	return Option.isSome(String.match(/^https?:\/\/[^\s]+$/iu)(text))
}

function dropped(payload: DataTransfer) {
	const file = payload.files.item(0)
	if (file !== null) return file
	return pipe(
		payload.getData(URI),
		String.split(/\r?\n/u),
		Array.map(String.trim),
		Array.findFirst(isLink),
		Option.orElse(() => Option.liftPredicate(String.trim(payload.getData(TEXT)), isLink)),
		Option.getOrUndefined
	)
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

function dragOver(available: boolean) {
	return (event: DragEvent) => {
		const payload = transfer(event)
		if (payload === undefined) return
		payload.dropEffect = Boolean.match(available, {
			onFalse: Function.constant('none' as const),
			onTrue: Function.constant('copy' as const)
		})
	}
}

// Catch the browser's default navigation even over a sheet or a signed-out page.
export function watchDrops(label: string, style: string, available: boolean) {
	return Stream.callback<File | string>(queue =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const target = document.createElement('div')
				target.popover = 'manual'
				target.setAttribute('role', 'status')
				target.style.cssText = style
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
					if (!available || target.matches(':popover-open')) return
					target.showPopover()
					target.style.display = 'grid'
				}

				function leave() {
					if (MutableRef.decrementAndGet(depth) <= 0) clear()
				}

				function drop(event: DragEvent) {
					clear()
					const payload = transfer(event)
					if (!available || payload === undefined) return
					const input = dropped(payload)
					if (input !== undefined) Queue.offerUnsafe(queue, input)
				}

				addEventListener('dragenter', enter, true)
				const over = dragOver(available)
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
