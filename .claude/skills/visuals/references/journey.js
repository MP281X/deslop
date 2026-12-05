// oxlint-disable-next-line @deslop/coding-standards/no-multiline-comment -- Agents read the step syntax from this header, which the visuals skill points to.
// Pass this file's text plus `play([...steps])` to preview_evaluate while the tab records. Steps:
// - 'Name' or {click: 'Name'} clicks the visible element with that accessible name, or a CSS selector (containing #, ., [, : or >).
// - {type, into} types into a field, which must keep the text; {press} presses a key.
// - {drag: 'Name', by: [dx, dy]} presses a mouse on the target, a range at its thumb, and lets go that many CSS pixels away;
// {swipe: 'up', on: 'Name'} runs a finger across the middle of the target, or of the page without `on`, up, down, left or right;
// {hold: 'Name', ms: 800} presses the target that long. None sends a click; a range follows the drag unless the app cancels the
// press, and a swipe scrolls what the browser would, after a pointercancel, unless a touch-action forbids it.
// - {see} waits for text the step brings, never a timer. A click or hold passes only if the address or a part of the page that
// was still changes, a drag or hold also if the target's value or aria-valuenow changes, a swipe if what it crosses scrolls, a key if
// focus moves; on a page that changes on its own, such as one with a clock, a step passes only through a `see` in it:
// {click: 'Rename', see: 'New name', label: 'Open rename'}.
// - Each step takes a `label` naming the action and field, never typed or private text.
// - A step may take `add`, `chg` and `del`, each a CSS selector, a name or a list of them, for what it adds, changes or removes; a cut dashes them green, amber and red, `del` where it was before the tap.
// A navigation ends the evaluation; the first failed step ends the run.
async function play(steps) {
	// Only a cursor is drawn over the page; the page itself is recorded at its real size, unscaled and unframed.
	document.querySelector('#journey')?.remove()
	const layer = document.createElement('div')
	layer.id = 'journey'
	// A popover sits in the top layer, so the cursor stays above the app's own modal dialogs once raised again.
	layer.popover = 'manual'
	layer.style.cssText =
		'position:fixed;inset:0;width:auto;height:auto;margin:0;padding:0;border:0;background:none;overflow:visible;z-index:2147483647;pointer-events:none'
	layer.innerHTML = `<svg width="20" height="29" viewBox="0 0 13 19" style="position:absolute;left:0;top:0;translate:${innerWidth / 2}px ${innerHeight}px;transition:translate .5s cubic-bezier(.4,0,.2,1)"><path d="M1 1v14.2l3.7-3.5 2.5 5.9 2.3-1-2.5-5.8H12z" fill="#f5f5f5" stroke="#0a0a0a" stroke-width="1.2" stroke-linejoin="round"/></svg>`
	document.documentElement.append(layer)
	layer.showPopover()
	const [cursor] = layer.children
	/** @type {{kind: string, parts: number[][], place: string, press: number, rect: number[]}[]} */
	const taps = []
	// The boxes of what the step removes, taken just before its tap.
	/** @type {number[][]} */
	const removed = []

	function sleep(ms) {
		return new Promise(resolve => {
			setTimeout(resolve, ms)
		})
	}
	function faded(element) {
		if (!element) return false
		return getComputedStyle(element).opacity === '0' || faded(element.parentElement)
	}
	function shown(element) {
		const rect = element.getBoundingClientRect()
		return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== 'hidden' && !faded(element)
	}
	function words(text) {
		return (text || '').trim().replaceAll(/\s+/gu, ' ')
	}
	function squashed(text) {
		return (text || '').replaceAll(/\s+/gu, '')
	}
	function ownLabel(element) {
		return (
			words(
				(element.getAttribute('aria-labelledby') || '')
					.split(' ')
					.filter(Boolean)
					.map(id => document.getElementById(id)?.textContent)
					.join(' ')
			) || words(element.getAttribute('aria-label'))
		)
	}
	// Content as the accessibility tree reads it: a child's own label stands for its text, hidden children add nothing and a block-level child is a separate word.
	/** @param {Node} node @returns {string} */
	function contentOf(node) {
		if (node instanceof Text) return node.data
		if (!(node instanceof Element) || node.matches('[aria-hidden="true"],script,style,template')) return ''
		const style = getComputedStyle(node)
		if (style.display === 'none' || style.visibility === 'hidden') return ''
		const text = ownLabel(node) || [...node.childNodes].map(contentOf).join('')
		if (style.display.startsWith('inline')) return text
		return ` ${text} `
	}
	// The name the accessibility tree gives a row, cell or control: its labelling, a field's label, its content, then its title or placeholder.
	function nameOf(element) {
		const names = [
			ownLabel(element),
			[...(element.labels || [])].map(label => label.textContent).join(' '),
			contentOf(element),
			element.getAttribute('title'),
			element.getAttribute('placeholder')
		]
		return names.map(words).find(Boolean) || ''
	}
	// A target is a CSS selector when it parses as one and uses selector syntax; anything else is a name.
	/** @param {string} target */
	function selects(target) {
		return /[#.[:>]/u.test(target) && CSS.supports(`selector(${target})`)
	}
	function query(target, pool) {
		if (selects(target)) return [...document.querySelectorAll(target)].find(shown)
		const text = squashed(target)
		const hits = [...document.querySelectorAll(pool)].filter(
			element =>
				!layer.contains(element) &&
				(squashed(element.textContent).includes(text) ||
					element.matches('[aria-label],[aria-labelledby],[title],[placeholder]') ||
					element.labels?.length > 0) &&
				nameOf(element) === target &&
				shown(element)
		)
		// The innermost element carrying the name, so a row's button wins over the row.
		return hits.find(element => !hits.some(other => other !== element && element.contains(other)))
	}
	/** @param {Element} element */
	function boxOf(element) {
		const rect = element.getBoundingClientRect()
		return [rect.left, rect.top, rect.right, rect.bottom]
	}
	// The boxes of what a step marks: every visible match of a selector, or the one element a name gives.
	/** @param {string | string[] | undefined} targets @returns {number[][]} */
	function boxesOf(targets) {
		return [targets ?? []].flat().flatMap(target => {
			if (selects(target)) return [...document.querySelectorAll(target)].filter(shown).map(boxOf)
			return [query(target, 'body *')].filter(Boolean).map(boxOf)
		})
	}
	// Targets may still be loading, so each one gets eight seconds to appear.
	/** @param {number} waited */
	async function find(name, pool, waited) {
		const element = query(name, pool)
		if (element) return element
		if (waited >= 8000) throw new Error(`no visible target "${name}"`)
		await sleep(200)
		return find(name, pool, waited + 200)
	}
	// A step matches another only by name and kind of place: a field in a dialog is not the same field inline.
	/** @param {Element} element */
	function placeOf(element) {
		const within = element.closest('dialog,[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')
		if (!within) return 'page'
		return `${within.getAttribute('role') || 'dialog'} ${ownLabel(within)}`.trim()
	}
	// The row around a target, so the cut doesn't slice through the text beside it.
	/** @param {Element} element @param {number[]} box */
	function line(element, box) {
		const row = element.parentElement?.getBoundingClientRect()
		// A `display: contents` parent has no box of its own.
		if (!row || row.width === 0 || row.height > (box[3] - box[1]) * 3) return []
		return [[row.left, row.top, row.right, row.bottom]]
	}
	/** @param {number[]} box */
	function seen(box) {
		return [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(innerWidth, box[2]), Math.min(innerHeight, box[3])]
	}
	/** @param {number[]} box */
	function spot(box) {
		return {x: box[0] + Math.min((box[2] - box[0]) / 2, 80), y: box[1] + (box[3] - box[1]) * 0.6}
	}
	// Moves the cursor to `pointOf` the target's visible box and notes it as the step's tap of that kind.
	/** @param {Element} element @param {string} kind @param {(box: number[]) => {x: number, y: number}} pointOf */
	async function aim(element, kind, pointOf) {
		element.scrollIntoView({block: 'nearest', inline: 'nearest'})
		const box = seen(boxOf(element))
		const point = pointOf(box)
		layer.hidePopover()
		layer.showPopover()
		cursor.style.translate = `${point.x}px ${point.y}px`
		await sleep(550)
		taps.push({kind, parts: [box, ...line(element, box)], place: placeOf(element), press: Date.now(), rect: box})
		return point
	}
	function enabled(element) {
		if (element.matches(':disabled, [aria-disabled="true"]')) throw new Error('target is disabled')
	}
	// A synthetic event reaches any element, so what a real pointer would hit decides whether this one counts, and it gets the events.
	/** @param {Element} element @param {{x: number, y: number}} point @returns {Element} */
	function struck(element, point) {
		const hit = document.elementFromPoint(point.x, point.y)
		if (!hit || !(element.contains(hit) || hit.contains(element))) {
			throw new Error('target is covered or outside the visible area')
		}
		if (element.contains(hit)) return hit
		return element
	}
	// Every event of a press goes to the element first pressed, as if it held the pointer, a mouse's with its compatibility event; returns whether the app let it proceed.
	/** @param {Element} element @param {string} type @param {{x: number, y: number}} point @param {string} pointerType @param {boolean} mouse */
	function send(element, type, point, pointerType, mouse) {
		const init = {
			bubbles: true,
			button: -Number(type === 'move'),
			buttons: Number(type === 'down' || type === 'move'),
			cancelable: true,
			clientX: point.x,
			clientY: point.y,
			composed: true,
			isPrimary: true,
			pointerId: 1,
			pointerType
		}
		const proceed = element.dispatchEvent(new PointerEvent(`pointer${type}`, init))
		if (mouse && type !== 'cancel') element.dispatchEvent(new MouseEvent(`mouse${type}`, init))
		return proceed
	}
	/** @param {Element} element @param {Element} target @param {{x: number, y: number}} point */
	function tap(element, target, point) {
		send(target, 'down', point, 'mouse', true)
		send(target, 'up', point, 'mouse', true)
		element.focus?.()
		element.click()
	}
	async function click(element) {
		enabled(element)
		const point = await aim(element, 'type', spot)
		tap(element, struck(element, point), point)
	}
	// The cursor and pointer go from `from` to `to` in twenty even moves over `ms`, `each` called at every one.
	/** @param {{x: number, y: number}} from @param {{x: number, y: number}} to @param {number} ms @param {(point: {x: number, y: number}, n: number) => void} each @param {number} n */
	async function glide(from, to, ms, each, n) {
		if (n > 20) return
		const point = {x: from.x + ((to.x - from.x) * n) / 20, y: from.y + ((to.y - from.y) * n) / 20}
		cursor.style.transitionDuration = '0s'
		cursor.style.translate = `${point.x}px ${point.y}px`
		each(point, n)
		await sleep(ms / 20)
		cursor.style.transitionDuration = '.5s'
		await glide(from, to, ms, each, n + 1)
	}
	/** @param {Element} element @returns {element is HTMLInputElement} */
	function isRange(element) {
		return element instanceof HTMLInputElement && element.type === 'range'
	}
	// The value at a point along a range, as the browser's own slider maps it.
	/** @param {HTMLInputElement} element @param {number} x */
	function valueAt(element, x) {
		const rect = element.getBoundingClientRect()
		const [min, max] = [Number(element.min || 0), Number(element.max || 100)]
		return min + ((x - rect.left) / rect.width) * (max - min)
	}
	// A drag on a range starts at its thumb, so pressing doesn't jump it.
	/** @param {Element} element @returns {(box: number[]) => {x: number, y: number}} */
	function thumbOf(element) {
		if (!isRange(element)) return spot
		return box => {
			const rect = element.getBoundingClientRect()
			const unit = valueAt(element, rect.left + rect.width) - valueAt(element, rect.left)
			return {
				x: rect.left + ((element.valueAsNumber - valueAt(element, rect.left)) / unit) * rect.width,
				y: (box[1] + box[3]) / 2
			}
		}
	}
	// Synthetic pointers run no browser default, so a range's value follows the drag here unless the app cancelled the press; the browser clamps and steps it.
	/** @param {Element} element @param {{x: number, y: number}} from @param {{x: number, y: number}} to */
	async function drag(element, from, to) {
		const free = send(element, 'down', from, 'mouse', true)
		const range = free && isRange(element)
		// The values the range takes, its own first.
		const values = [element.value]
		await glide(
			from,
			to,
			600,
			point => {
				send(element, 'move', point, 'mouse', free)
				if (!range) return
				Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(
					element,
					String(valueAt(element, point.x))
				)
				if (element.value === values.at(-1)) return
				values.push(element.value)
				element.dispatchEvent(new Event('input', {bubbles: true}))
			},
			1
		)
		send(element, 'up', to, 'mouse', free)
		if (values.length > 1) element.dispatchEvent(new Event('change', {bubbles: true}))
	}
	/** @type {Record<string, number[]>} */
	const DIRECTIONS = {down: [0, 1], left: [-1, 0], right: [1, 0], up: [0, -1]}
	// A swipe crosses the middle three fifths of the target's visible box.
	/** @param {number[]} box @param {string} direction */
	function stroke(box, direction) {
		const [dx, dy] = DIRECTIONS[direction].map((sign, axis) => sign * 0.6 * (box[axis + 2] - box[axis]))
		const middle = {x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2}
		return [
			{x: middle.x - dx / 2, y: middle.y - dy / 2},
			{x: middle.x + dx / 2, y: middle.y + dy / 2}
		]
	}
	// What a finger moving the page by `delta` scrolls, as the browser picks it: the nearest element from `element` up with room that way, unless a touch-action on the way forbids panning that axis.
	/** @param {Element | null} element @param {number[]} delta @returns {Element | undefined} */
	function scrollerOf(element, delta) {
		if (!element) return undefined
		// 0 along x, 1 along y.
		const axis = Number(delta[0] === 0)
		const style = getComputedStyle(element)
		if (!['auto', 'manipulation'].includes(style.touchAction) && !style.touchAction.includes(`pan-${'xy'[axis]}`)) {
			return undefined
		}
		const position = [element.scrollLeft, element.scrollTop][axis]
		const end = [element.scrollWidth - element.clientWidth, element.scrollHeight - element.clientHeight][axis]
		if (
			(element === document.scrollingElement ||
				/auto|scroll|overlay/u.test([style.overflowX, style.overflowY][axis])) &&
			((delta[axis] > 0 && position < end - 1) || (delta[axis] < 0 && position > 0))
		) {
			return element
		}
		return scrollerOf(element.parentElement, delta)
	}
	// Where the scrolling boxes around a point stand, to tell whether a swipe moved one.
	/** @param {{x: number, y: number}} point */
	function scrolledAt(point) {
		/** @param {Element | null} element @returns {string} */
		function from(element) {
			if (!element) return ''
			return `${element.scrollLeft},${element.scrollTop} ${from(element.parentElement)}`
		}
		return from(document.elementFromPoint(point.x, point.y))
	}
	// Synthetic touches run no browser default, so the swipe scrolls here as a browser does: once the finger moves, the app's pointer gets a pointercancel and the scroller follows the finger.
	/** @param {Element} element @param {{x: number, y: number}} from @param {{x: number, y: number}} to */
	async function swipe(element, from, to) {
		const delta = [from.x - to.x, from.y - to.y]
		send(element, 'down', from, 'touch', false)
		const scroller = scrollerOf(document.elementFromPoint(from.x, from.y), delta)
		await glide(
			from,
			to,
			300,
			(point, n) => {
				if (!scroller || n === 1) send(element, 'move', point, 'touch', false)
				if (!scroller) return
				if (n === 1) send(element, 'cancel', point, 'touch', false)
				scroller.scrollBy({behavior: 'instant', left: delta[0] / 20, top: delta[1] / 20})
			},
			1
		)
		if (!scroller) send(element, 'up', to, 'touch', false)
	}
	/** @param {Element} element @param {{x: number, y: number}} point @param {number} ms */
	async function hold(element, point, ms) {
		const free = send(element, 'down', point, 'mouse', true)
		await sleep(ms)
		send(element, 'up', point, 'mouse', free)
	}
	// React tracks a field's value through the prototype's setter, so typing goes through it.
	/** @param {number} end */
	async function typeFrom(element, text, end) {
		if (end > text.length) {
			element.dispatchEvent(new Event('change', {bubbles: true}))
			return
		}
		Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, text.slice(0, end))
		element.dispatchEvent(new InputEvent('input', {bubbles: true, data: text[end - 1], inputType: 'insertText'}))
		await sleep(70)
		await typeFrom(element, text, end + 1)
	}
	function tabbable(from) {
		const order = [
			...document.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex]:not([tabindex^="-"])')
		].filter(element => !layer.contains(element) && !element.matches(':disabled') && shown(element))
		return order.at((order.indexOf(from) + 1) % order.length)
	}
	function press(key) {
		const target = document.activeElement || document.body
		const proceed = target.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, cancelable: true, key}))
		target.dispatchEvent(new KeyboardEvent('keyup', {bubbles: true, key}))
		// Synthetic keys run no browser default, so the two defaults a flow relies on are done here unless the app cancelled the key.
		if (proceed && key === 'Enter') {
			if (target.form && target.matches('input')) target.form.requestSubmit()
			else if (target.matches('a[href],button,summary')) target.click()
		}
		if (proceed && key === 'Tab') tabbable(target)?.focus()
	}
	// Typed text is never captioned: a recording must not show a secret or private text.
	function captionOf(step) {
		if (step.label) return step.label
		if (step.type !== undefined) return `Type into ${step.into}`
		if (step.see !== undefined) return step.see
		if (step.swipe !== undefined) return `Swipe ${step.swipe}`
		return step.say ?? step.press ?? step.click ?? step.drag ?? step.hold
	}
	/** @param {() => boolean} changed @param {number} waited */
	async function waitForChange(changed, waited) {
		if (changed()) return true
		if (waited >= 1500) return false
		await sleep(100)
		return waitForChange(changed, waited + 100)
	}
	// Runs the action and reports whether the page answered it within the wait: a new address, what `extra` sees, or, on a page that was still for the second before, a DOM change outside the overlay. A page that changes on its own cannot show which change is the answer, so `still` is false and the step must name what it shows; an update that happens to land in a still page's wait counts as its answer.
	/** @template T @param {() => T | Promise<T>} prepare @param {(prepared: T) => void | Promise<void>} action @param {(prepared: T) => boolean} extra */
	async function responds(prepare, action, extra) {
		const from = location.href
		/** @type {MutationRecord[]} */
		const records = []
		const observer = new MutationObserver(found => {
			records.push(...found)
		})
		observer.observe(document, {attributes: true, characterData: true, childList: true, subtree: true})
		/** @param {MutationRecord} record */
		function shows(record) {
			return record.target.isConnected && !layer.contains(record.target)
		}
		try {
			const [prepared] = await Promise.all([prepare(), sleep(1000)])
			records.push(...observer.takeRecords())
			const still = !records.some(shows)
			const before = records.length
			await action(prepared)
			const changed = await waitForChange(
				() => location.href !== from || extra(prepared) || (still && records.slice(before).some(shows)),
				0
			)
			return {changed, still}
		} finally {
			observer.disconnect()
		}
	}
	// Why a step without `see` failed: nothing answered, or the page's own changes hide whether anything did.
	function unanswered(still, action) {
		if (still) return `the page did not respond to ${action}`
		return `the page changes on its own, so add \`see\` with the text ${action} should show`
	}
	async function act(step) {
		const targets = 'body *'
		const results = []
		// Text already on the page cannot show what a click or key did, so it is looked for at the last moment before the action.
		function unseen() {
			if (step.see !== undefined && query(step.see, targets)) {
				throw new Error(`"${step.see}" was on the page before the step: name text the step brings`)
			}
		}
		// What the step removes is boxed where it still is, and must be there.
		function gone() {
			const boxes = boxesOf(step.del)
			if (step.del !== undefined && boxes.length === 0) {
				throw new Error(`nothing to remove: ${step.del} is not on the page`)
			}
			removed.push(...boxes)
		}
		// A tap, drag, swipe or hold passes when the page responds or `sample`, taken once aimed, changes.
		/** @param {string} kind @param {Element} element @param {(box: number[]) => {x: number, y: number}} pointOf @param {(target: Element, point: {x: number, y: number}) => void | Promise<void>} perform @param {(point: {x: number, y: number}) => string} sample */
		async function gesture(kind, element, pointOf, perform, sample) {
			enabled(element)
			const responded = await responds(
				async () => {
					const point = await aim(element, kind, pointOf)
					return {point, was: sample(point)}
				},
				async prepared => {
					unseen()
					gone()
					// The press is when the pointer goes down, after the wait for a still page.
					taps.at(-1).press = Date.now()
					await perform(struck(element, prepared.point), prepared.point)
				},
				prepared => sample(prepared.point) !== prepared.was
			)
			// A step that names what it should show is proven by that text instead.
			if (!responded.changed && step.see === undefined) throw new Error(unanswered(responded.still, `the ${kind}`))
			if (responded.changed) results.push('the page responded')
		}
		if (step.click !== undefined) {
			const element = await find(step.click, targets, 0)
			// Only a text field counts focus as a response: any click focuses a button.
			const field = element.matches('input,textarea,select')
			await gesture(
				'tap',
				element,
				spot,
				(target, point) => {
					tap(element, target, point)
				},
				() => `${element.checked} ${field && document.activeElement === element}`
			)
		}
		if (step.type !== undefined) {
			const field = await find(step.into, 'input,textarea', 0)
			gone()
			await click(field)
			await typeFrom(field, step.type, 1)
			await sleep(150)
			if (field.value !== step.type) throw new Error('the field did not keep the typed text')
			results.push('the field holds the text')
		}
		if (step.press !== undefined) {
			const responded = await responds(
				() => document.activeElement,
				() => {
					unseen()
					gone()
					press(step.press)
				},
				before => document.activeElement !== before
			)
			if (!responded.changed && step.see === undefined) throw new Error(unanswered(responded.still, step.press))
			if (responded.changed) results.push('the page responded')
		}
		// A drag or hold also passes when the target's value moves, as a range's or a slider's does.
		/** @param {Element} element */
		function valueOf(element) {
			return `${element.value} ${element.getAttribute('aria-valuenow')}`
		}
		if (step.drag !== undefined) {
			if (!Array.isArray(step.by) || step.by.length !== 2) throw new Error('a drag needs `by: [dx, dy]`')
			const element = await find(step.drag, targets, 0)
			await gesture(
				'drag',
				element,
				thumbOf(element),
				async (target, point) => {
					const to = {x: point.x + Number(step.by[0]), y: point.y + Number(step.by[1])}
					await drag(target, point, to)
					// The cut keeps where the drag ended in frame.
					taps.at(-1).parts.push(seen(boxOf(element)), [to.x - 8, to.y - 8, to.x + 8, to.y + 8])
				},
				() => valueOf(element)
			)
		}
		if (step.swipe !== undefined) {
			if (!Array.isArray(DIRECTIONS[step.swipe])) throw new Error('a swipe goes up, down, left or right')
			const element = (step.on !== undefined && (await find(step.on, targets, 0))) || document.documentElement
			await gesture(
				'swipe',
				element,
				box => stroke(box, step.swipe)[0],
				(target, point) => swipe(target, point, stroke(seen(boxOf(element)), step.swipe)[1]),
				scrolledAt
			)
		}
		if (step.hold !== undefined) {
			const element = await find(step.hold, targets, 0)
			await gesture(
				'hold',
				element,
				spot,
				(target, point) => hold(target, point, step.ms ?? 800),
				() => valueOf(element)
			)
		}
		if (step.see !== undefined) {
			await find(step.see, targets, 0)
			results.push('found')
		}
		// What the step adds or changes must be there once it has run.
		await Promise.all([step.add ?? [], step.chg ?? []].flat(2).map(target => find(target, targets, 0)))
		if (step.say !== undefined) results.push('shown')
		return results.join(', ')
	}
	/** @param {number} index */
	async function run(index, outcomes, marks) {
		if (index === steps.length) return {marks, outcomes}
		const step = Object.assign(
			{},
			typeof steps[index] === 'string' && {click: steps[index]},
			typeof steps[index] === 'object' && steps[index]
		)
		const label = captionOf(step)
		const start = Date.now()
		const focused = placeOf(document.activeElement ?? document.body)
		taps.splice(0)
		removed.splice(0)
		const result = await act(step).then(
			ok => ({ok}),
			error => ({error: error.message})
		)
		if (result.error !== undefined) {
			return {marks, outcomes: [...outcomes, `${index + 1} ${label}: failed, ${result.error}`]}
		}
		await sleep(900)
		const pressed = taps.at(-1)
		// What the step left open stays in frame when the recording is cut.
		const open = [
			...document.querySelectorAll(
				'dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],:popover-open'
			)
		]
			.filter(element => !layer.contains(element) && shown(element))
			.map(element => {
				const rect = element.getBoundingClientRect()
				return [rect.left, rect.top, rect.right, rect.bottom]
			})
		marks.push({
			add: boxesOf(step.add),
			chg: boxesOf(step.chg),
			del: [...removed],
			end: Date.now(),
			key: `${label} @ ${pressed?.place ?? focused}`,
			kind: pressed?.kind,
			label,
			parts: [...(pressed?.parts ?? []), ...open],
			press: pressed?.press,
			rect: pressed?.rect,
			start
		})
		return run(index + 1, [...outcomes, `${index + 1} ${label}: ${result.ok}`], marks)
	}

	// The recording starts in the same turn, so the first step waits for it; the last frame stays until it stops.
	await sleep(400)
	const ran = await run(0, [], [])
	setTimeout(() => {
		layer.remove()
	}, 5000)
	return {marks: ran.marks, outcomes: ran.outcomes, viewport: [innerWidth, innerHeight]}
}
