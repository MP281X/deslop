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
	const targets = journeyTargets(layer)
	const pointer = journeyPointer(layer, targets)
	// The boxes of what the step removes, taken just before its tap.
	/** @type {number[][]} */
	const removed = []
	const stepper = journeyStep(layer, targets, pointer, removed)
	/** @param {number} index */
	async function run(index, outcomes, marks) {
		if (index === steps.length) return {marks, outcomes}
		const step = Object.assign(
			{},
			typeof steps[index] === 'string' && {click: steps[index]},
			typeof steps[index] === 'object' && steps[index]
		)
		const label = stepper.captionOf(step)
		const start = Date.now()
		const focused = targets.placeOf(document.activeElement ?? document.body)
		pointer.taps.splice(0)
		removed.splice(0)
		const result = await stepper.act(step).then(
			ok => ({ok}),
			error => ({error: error.message})
		)
		if (result.error !== undefined) {
			return {marks, outcomes: [...outcomes, `${index + 1} ${label}: failed, ${result.error}`]}
		}
		await targets.sleep(900)
		const pressed = pointer.taps.at(-1)
		// What the step left open stays in frame when the recording is cut.
		const open = [
			...document.querySelectorAll(
				'dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],:popover-open'
			)
		]
			.filter(element => !layer.contains(element) && targets.shown(element))
			.map(element => {
				const rect = element.getBoundingClientRect()
				return [rect.left, rect.top, rect.right, rect.bottom]
			})
		marks.push({
			add: targets.boxesOf(step.add),
			chg: targets.boxesOf(step.chg),
			del: [...removed],
			end: Date.now(),
			key: `${label} @ ${pressed?.place ?? focused}`,
			kind: pressed?.kind,
			label,
			parts: [...(pressed?.parts ?? []), ...targets.boxesOf(step.see), ...open],
			press: pressed?.press,
			rect: pressed?.rect,
			start
		})
		return run(index + 1, [...outcomes, `${index + 1} ${label}: ${result.ok}`], marks)
	}

	// The recording starts in the same turn, so the first step waits for it; the last frame stays until it stops.
	await targets.sleep(400)
	const ran = await run(0, [], [])
	setTimeout(() => {
		layer.remove()
	}, 5000)
	return {build: journeyBuild, marks: ran.marks, outcomes: ran.outcomes, viewport: [innerWidth, innerHeight]}
}
