import {Array, Effect, MutableRef, Option, Queue, Stream, String, pipe} from 'effect'

import {FONT} from './style.ts'

import {colors} from '#src/shared/styles.ts'

const URI = 'text/uri-list'
const TEXT = 'text/plain'
const ONE_FILE = 'Drop one file at a time.'
const REFUSAL_SHOWN = '4 seconds'

function isLink(text: string) {
	return Option.isSome(String.match(text, /^https?:\/\/[^\s]+$/iu))
}

// Link and text editing belong to the field, including children of rich text editors.
export function editsText(target: unknown) {
	return target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea'))
}

function transfer(event: DragEvent) {
	if (
		event.dataTransfer === null ||
		(editsText(event.target) && !Array.contains(event.dataTransfer.types, 'Files')) ||
		!Array.some(event.dataTransfer.types, type => type === 'Files' || type === URI || type === TEXT)
	) {
		return undefined
	}
	event.preventDefault()
	return event.dataTransfer
}

// A drag names its files before the drop can read them, so more than one is refused before any is read.
function several(payload: DataTransfer) {
	return payload.files.length > 1 || Array.countBy(Array.fromIterable(payload.items), item => item.kind === 'file') > 1
}

// Catch the browser's default navigation even over a sheet or a signed-out page. One file or link at a time: a drag of several says so and reads none of them.
export function dropTarget(label: string, accent: string, options: {available: boolean}) {
	function over(event: DragEvent) {
		const payload = transfer(event)
		if (payload === undefined) return
		payload.dropEffect = options.available && !several(payload) ? ('copy' as const) : ('none' as const)
	}

	return Stream.callback<File | string>(
		Effect.fnUntraced(function* (dropped) {
			const refused = yield* Queue.unbounded<void>()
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

			function show(text: string) {
				target.textContent = text
				if (target.matches(':popover-open')) return
				target.showPopover()
				target.style.display = 'grid'
			}

			function enter(event: DragEvent) {
				const payload = transfer(event)
				if (payload === undefined) return
				MutableRef.increment(depth)
				if (options.available) show(several(payload) ? ONE_FILE : label)
			}

			function leave() {
				if (MutableRef.decrementAndGet(depth) <= 0) clear()
			}

			function drop(event: DragEvent) {
				clear()
				const payload = transfer(event)
				if (!options.available || payload === undefined) return
				if (several(payload)) {
					show(ONE_FILE)
					Queue.offerUnsafe(refused, undefined)
					return
				}

				const file = payload.files.item(0)
				if (file !== null) {
					Queue.offerUnsafe(dropped, file)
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

				if (input !== undefined) Queue.offerUnsafe(dropped, input)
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
			// A refusal stays until it has been read, unless another drag has begun over it.
			yield* Stream.fromQueue(refused).pipe(
				Stream.debounce(REFUSAL_SHOWN),
				Stream.runForEach(() => Effect.sync(() => MutableRef.get(depth) === 0 && clear())),
				Effect.forkScoped
			)
		})
	)
}
