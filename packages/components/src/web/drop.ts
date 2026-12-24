import {Array, Effect, MutableRef, Option, Predicate, Queue, Stream, String, pipe} from 'effect'

const URI = 'text/uri-list'
const TEXT = 'text/plain'

function isLink(text: string) {
	return Option.isSome(String.match(text, /^https?:\/\/[^\s]+$/iu))
}

// Link and text editing belong to the field, including children of rich text editors.
export function editsText(target: unknown) {
	return target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea'))
}

// A file is claimed too, so the browser never opens it in place of the page.
function transfer(event: DragEvent) {
	if (
		Predicate.isNull(event.dataTransfer) ||
		(editsText(event.target) && !Array.contains(event.dataTransfer.types, 'Files')) ||
		!Array.some(event.dataTransfer.types, type => type === 'Files' || type === URI || type === TEXT)
	) {
		return undefined
	}
	event.preventDefault()
	return event.dataTransfer
}

// Catch the browser's default navigation even over a sheet or a signed-out page. Only links are taken: a drag that holds a file, such as a picture from another page, does nothing.
export function dropTarget(label: string, options: {available: boolean}) {
	function takes(payload: DataTransfer) {
		return options.available && !Array.contains(payload.types, 'Files')
	}

	function over(event: DragEvent) {
		const payload = transfer(event)
		if (Predicate.isUndefined(payload)) return
		payload.dropEffect = takes(payload) ? ('copy' as const) : ('none' as const)
	}

	return Stream.callback<string>(
		Effect.fnUntraced(function* (dropped) {
			const target = document.createElement('div')
			target.popover = 'manual'
			target.setAttribute('role', 'status')
			target.className = 'ui-drop'
			target.textContent = label
			document.body.append(target)
			const depth = MutableRef.make(0)

			function clear() {
				MutableRef.set(depth, 0)
				target.hidePopover()
			}

			function enter(event: DragEvent) {
				const payload = transfer(event)
				if (Predicate.isUndefined(payload)) return
				MutableRef.increment(depth)
				if (takes(payload)) target.togglePopover(true)
			}

			function leave() {
				if (MutableRef.decrementAndGet(depth) <= 0) clear()
			}

			function drop(event: DragEvent) {
				clear()
				const payload = transfer(event)
				if (Predicate.isUndefined(payload) || !takes(payload)) return
				const input = pipe(
					payload.getData(URI),
					String.split(/\r?\n/u),
					Array.map(String.trim),
					Array.findFirst(isLink),
					Option.orElse(() => Option.liftPredicate(String.trim(payload.getData(TEXT)), isLink)),
					Option.getOrUndefined
				)

				if (Predicate.isNotUndefined(input)) Queue.offerUnsafe(dropped, input)
			}

			addEventListener('dragenter', enter, true)
			addEventListener('dragover', over, true)
			addEventListener('dragleave', leave, true)
			addEventListener('dragend', clear, true)
			addEventListener('blur', clear)
			addEventListener('drop', drop, true)
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					removeEventListener('dragenter', enter, true)
					removeEventListener('dragover', over, true)
					removeEventListener('dragleave', leave, true)
					removeEventListener('dragend', clear, true)
					removeEventListener('blur', clear)
					removeEventListener('drop', drop, true)
					target.remove()
				})
			)
		})
	)
}
