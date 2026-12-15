const text = s =>
	String(s ?? '')
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('"', '&quot;')
const icon = (d, fill = 'none') =>
	'<svg aria-hidden="true" viewBox="0 0 24 24" fill="' +
	fill +
	'" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' +
	d +
	'"/></svg>'
const SIDES = {After: icon('M4 13l5 5L20 6'), Before: icon('M3 11a9 9 0 1 1 2.6 7M3 5v6h6M12 7v5l3 2')}
const playIcon = icon('M7 4.5v15l12-7.5z', 'currentColor')
const TONES = ['add', 'chg', 'del', 'tap']
function file(key) {
	if (!files[key]) throw Error('Missing media: ' + key)
	return files[key]
}
function sized(w, h, html) {
	if (!(w > 0 && h > 0)) throw Error('Invalid media size')
	return '<div class="crop"><div class="shot" style="aspect-ratio:' + w + '/' + h + '">' + html + '</div></div>'
}
// A mock drawn at `width` px, the narrowest it holds. A narrower column scales it down and a wider one lets it grow.
function crop(width, html) {
	if (!(width > 0)) throw Error('Invalid crop width')
	return '<div class="crop"><div class="draw" data-w="' + width + '">' + html + '</div></div>'
}
// A capture of w by h. Each mark is [tone, x, y, width, height] in the capture's coordinates.
function shot(key, alt, w, h, ...marks) {
	const boxes = marks.map(([tone, x, y, mw, mh]) => {
		if (!TONES.includes(tone) || !(x >= 0 && y >= 0 && mw > 0 && mh > 0 && x + mw <= w && y + mh <= h))
			throw Error('Mark outside capture')
		const box = [x / w, y / h, mw / w, mh / h].map(part => part * 100 + '%')
		return (
			'<i data-mark="' +
			tone +
			'" style="left:' +
			box[0] +
			';top:' +
			box[1] +
			';width:' +
			box[2] +
			';height:' +
			box[3] +
			'"></i>'
		)
	})
	return sized(w, h, '<img alt="' + text(alt) + '" src="' + file(key) + '">' + boxes.join(''))
}
// A recording of w by h that rests on a poster of its end state.
function clip(key, poster, alt, w, h) {
	return sized(
		w,
		h,
		'<video muted playsinline preload="metadata" aria-label="' +
			text(alt) +
			'" poster="' +
			file(poster) +
			'" src="' +
			file(key) +
			'"></video>'
	)
}

// A mark's offset plus its stroke: how far its dashes reach past the element.
const REACH = 3.5
// Turn inward every mark that a clip between it and the crop would cut. In a rounded clip's corner the mark takes that radius, so its dashed corner stays inside the curve.
function keepMarks(edge, scale) {
	const reach = REACH / scale
	for (const mark of edge.querySelectorAll('[data-mark]')) {
		const box = mark.getBoundingClientRect()
		let cut = false,
			radius = 0
		for (let el = mark.parentElement; !cut; el = el.parentElement) {
			if (el === edge || getComputedStyle(el).overflow !== 'visible') {
				const r = el.getBoundingClientRect(),
					left = r.left + el.clientLeft,
					top = r.top + el.clientTop,
					right = left + el.clientWidth,
					bottom = top + el.clientHeight
				cut =
					box.left - reach < left || box.top - reach < top || box.right + reach > right || box.bottom + reach > bottom
				// The crop's own corners clip the mock, and the crop is not scaled.
				const round =
					el === edge
						? parseFloat(getComputedStyle(edge.parentElement).borderTopLeftRadius) / scale
						: parseFloat(getComputedStyle(el).borderTopLeftRadius)
				const corner =
					(box.left - left < round || right - box.right < round) &&
					(box.top - top < round || bottom - box.bottom < round)
				if (cut && corner) radius = round
			}
			if (el === edge) break
		}
		mark.toggleAttribute('data-inset', cut)
		mark.style.borderRadius = radius ? radius + 'px' : ''
	}
}
// Scale a mock to its column. Marks are measured unscaled, where every browser reports the same boxes.
function fit(frame) {
	const inner = frame.firstElementChild
	if (!inner.dataset.w) return keepMarks(inner, 1)
	const scale = Math.min(1, frame.clientWidth / inner.dataset.w)
	inner.style.zoom = ''
	inner.style.width = scale < 1 ? inner.dataset.w + 'px' : ''
	inner.style.setProperty('--z', scale)
	keepMarks(inner, scale)
	inner.style.zoom = scale
}
// Crop widths follow the viewport, and a late image can move a mark.
function fitAll() {
	document.querySelectorAll('.crop').forEach(fit)
	const page = document.documentElement
	if (page.scrollWidth > page.clientWidth) console.warn('The page scrolls sideways at ' + page.clientWidth + 'px')
}
addEventListener('load', fitAll)
addEventListener('resize', fitAll)
// Safari on a fold resizes the window at the panel's width and settles its columns later, with no resize of its own, so each crop refits whenever its own box changes.
const refit = new ResizeObserver(entries => entries.forEach(entry => fit(entry.target)))

if (FRAME && (FRAME.section < FIRST || FRAME.section >= FIRST + COUNT)) throw Error('Section outside this page')
let cursor = 0
// A column is [label, cell] or, for a journey, [label, [step, cell], …]. After and Before sit side by side, other labels are lettered variants in a rail, and journeys run down one column each.
function panel(title, columns, note = '') {
	const no = FIRST + cursor++
	if (cursor > COUNT) throw Error('Section count exceeds the allocated range')
	const order = ([label]) => (label === 'Before') - (label === 'After')
	const list = columns.toSorted((a, b) => order(a) - order(b))
	const journey = list.some(column => Array.isArray(column[1]))
	const steps = list[0].length - 1
	if (
		!steps ||
		(!journey && steps > 1) ||
		list.some(column => column.length - 1 !== steps || column.slice(1).some(cell => Array.isArray(cell) !== journey))
	)
		throw Error('Unmatched steps')
	const variants = list.filter(([label]) => !SIDES[label]).length > 1
	let letter = 0
	const labels = list.map(([label]) => (SIDES[label] ? label : variants ? String.fromCharCode(65 + letter++) : 'Only'))
	if (FRAME && no !== FRAME.section) return
	const cells = list.map(([label, ...rest], index) => {
		const badge = SIDES[label] ?? (variants ? '<b>' + labels[index] + '</b>' : '')
		const side = SIDES[label] ? ' ' + label.toLowerCase() : ''
		return (
			'<p class="cap' +
			side +
			'">' +
			badge +
			text(label) +
			'</p>' +
			rest
				.map(cell => (journey ? '<p class="step">' + text(cell[0]) + '</p>' + cell[1] : cell))
				.join('<p class="arrow" aria-hidden="true">↓</p>')
		)
	})
	const rows = Array.from({length: steps}, () => (journey ? 'auto 1fr' : '1fr')).join(' auto ')
	const rail = !journey && list.some(([label]) => !SIDES[label])
	const section = document.createElement('section')
	if (FRAME) section.style.setProperty('--gap', FRAME.viewport < 640 ? '8px' : '12px')
	section.innerHTML =
		'<header><b>' +
		no +
		'</b><h2>' +
		text(title) +
		'</h2>' +
		(note ? '<small>' + text(note) + '</small>' : '') +
		'</header><div class="grid' +
		(rail ? ' rail" tabindex="0' : '') +
		'" role="group" aria-label="' +
		text(title) +
		'" style="--n:' +
		list.length +
		';grid-template-rows:auto ' +
		rows +
		'">' +
		cells.join('') +
		'</div>'
	if (FRAME) {
		if (labels.filter(label => label === FRAME.choice).length !== 1) throw Error('Expected one accepted column')
		if (FRAME.step > steps) throw Error('Missing accepted frame')
		const index = labels.indexOf(FRAME.choice) * steps + FRAME.step - 1
		const frames = section.querySelectorAll('.grid > .crop')
		const frame = frames[index]
		if (frames.length !== list.length * steps || !frame || frame.querySelector('video')) {
			throw Error('Expected an accepted still')
		}
		// Measure the original column before removing its neighbours and the preview gutter.
		const gutter = innerWidth - document.body.getBoundingClientRect().width
		section.style.width = FRAME.viewport - gutter + 'px'
		document.body.append(section)
		const mock = frame.querySelector('.draw')
		const width = Math.max(frame.firstElementChild.getBoundingClientRect().width, Number(mock?.dataset.w ?? 0))
		if (mock) mock.dataset.w = String(width)
		frame.style.maxWidth = width + 'px'
		frame.querySelectorAll('[data-mark]').forEach(el => el.removeAttribute('data-mark'))
		frame.style.border = '0'
		frame.style.borderRadius = '0'
		document.documentElement.style.padding = '0'
		section.replaceWith(frame)
		refit.observe(frame)
		return
	}
	const videos = section.querySelectorAll('video')
	if (videos.length) {
		const button = document.createElement('button')
		button.type = 'button'
		button.innerHTML = playIcon + (videos.length === 2 ? 'Play both' : 'Play')
		// Both clips play or neither does, so a failed clip never leaves the other running alone.
		button.onclick = async () => {
			button.innerHTML = playIcon + (videos.length === 2 ? 'Play both' : 'Play')
			for (const video of videos) {
				video.pause()
				video.currentTime = 0
			}
			const failed = (await Promise.allSettled([...videos].map(video => video.play()))).find(
				result => result.status === 'rejected'
			)
			if (!failed) return
			for (const video of videos) video.pause()
			button.innerHTML = playIcon + 'Playback failed'
			console.error(failed.reason)
		}
		section.firstElementChild.append(button)
	}
	document.body.append(section)
	section.querySelectorAll('.crop').forEach(crop => refit.observe(crop))
}
