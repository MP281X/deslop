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
	return '<div class="crop"><div class="shot" style="--r:' + w / h + '">' + html + '</div></div>'
}
// A mock drawn at `width` px, the narrowest it holds. A narrower column scales it down and a wider one lets it grow.
function crop(width, html) {
	if (!(width > 0)) throw Error('Invalid crop width')
	return '<div class="crop"><div class="draw" data-w="' + width + '">' + html + '</div></div>'
}
// A capture of w by h. Each mark is [tone, x, y, width, height] in the capture's coordinates. One ['area', x, y, width, height] shows only that region, at a legible scale.
function shot(key, alt, w, h, ...marks) {
	const area = marks.find(([tone]) => tone === 'area') ?? ['area', 0, 0, w, h]
	const [, ax, ay, aw, ah] = area
	if (!(ax >= 0 && ay >= 0 && aw > 0 && ah > 0 && ax + aw <= w && ay + ah <= h)) throw Error('Area outside capture')
	const boxes = marks
		.filter(([tone]) => tone !== 'area')
		.map(([tone, x, y, mw, mh]) => {
			if (!TONES.includes(tone) || !(x >= ax && y >= ay && mw > 0 && mh > 0 && x + mw <= ax + aw && y + mh <= ay + ah))
				throw Error('Mark outside capture or area')
			const box = [(x - ax) / aw, (y - ay) / ah, mw / aw, mh / ah].map(part => part * 100 + '%')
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
	const view =
		'<span class="view"><img alt="' +
		text(alt) +
		'" src="' +
		file(key) +
		'" style="width:' +
		(w / aw) * 100 +
		'%;left:' +
		(-ax / aw) * 100 +
		'%;top:' +
		(-ay / ah) * 100 +
		'%"></span>'
	return sized(aw, ah, view + boxes.join(''))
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
// A mock's own scale in its column. Marks are measured unscaled, where every browser reports the same boxes.
function measure(frame) {
	const inner = frame.firstElementChild
	if (!inner.dataset.w) return 1
	inner.style.zoom = ''
	inner.style.width = inner.dataset.w + 'px'
	return Math.min(
		1,
		frame.clientWidth / inner.dataset.w,
		parseFloat(getComputedStyle(frame).maxHeight) / inner.scrollHeight
	)
}
function scaleTo(frame, scale) {
	const inner = frame.firstElementChild
	if (!inner.dataset.w) return keepMarks(inner, 1)
	inner.style.width = scale < 1 ? inner.dataset.w + 'px' : ''
	inner.style.setProperty('--z', scale)
	keepMarks(inner, scale)
	inner.style.zoom = scale
}
// Frames in one row share the smallest scale, so compared mocks keep their true relative size.
function fit(frame) {
	const cell = frame.closest('[data-row]')
	const frames = cell
		? [...cell.parentElement.querySelectorAll(':scope > [data-row="' + cell.dataset.row + '"] > .crop')]
		: [frame]
	const scale = Math.min(...frames.map(measure))
	for (const each of frames) scaleTo(each, scale)
}
// Crop widths follow the viewport, and a late image can move a mark.
function fitAll() {
	document.querySelectorAll('.crop').forEach(fit)
	const page = document.documentElement
	if (page.scrollWidth > page.clientWidth) console.warn('The page scrolls sideways at ' + page.clientWidth + 'px')
}
// A font file named after its family, hyphens for spaces, draws the mocks in the real typeface instead of a fallback.
for (const key of Object.keys(files).filter(key => key.endsWith('.woff2')))
	document.fonts.add(
		new FontFace(key.slice(0, -6).replaceAll('-', ' '), 'url(' + files[key] + ')', {weight: '100 900'})
	)
document.fonts.ready.then(fitAll)
addEventListener('load', fitAll)
addEventListener('resize', fitAll)
// Safari on a fold resizes the window at the panel's width and settles its columns later, with no resize of its own, so each crop refits whenever its own box changes.
const refit = new ResizeObserver(entries => entries.forEach(entry => fit(entry.target)))

if (FRAME && (FRAME.section < FIRST || FRAME.section >= FIRST + COUNT)) throw Error('Section outside this page')
let cursor = 0
// A column is [label, cell] or [label, [row, cell], …]. Columns sit side by side: After before Before, otherwise lettered variants. Rows are a journey's steps or the parts compared, named the same in every column. A mockup is a design question: it needs 2–3 variants and `pick`, the letter you recommend.
function panel(title, columns, note = '', pick = '') {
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
	const named = list.filter(([label]) => !SIDES[label])
	const variants = named.length > 1
	let letter = 0
	const labels = list.map(([label]) => (SIDES[label] ? label : variants ? String.fromCharCode(65 + letter++) : 'Only'))
	const html = list.flat(2).join('')
	if (html.includes('class="draw"') && !list.some(([label]) => SIDES[label])) {
		if (named.length < 2 || named.length > 3) throw Error(no + ': a mockup shows 2–3 genuinely different variants')
		if (!labels.includes(pick)) throw Error(no + ': set pick to the letter you recommend')
	}
	if (FRAME && no !== FRAME.section) return
	const caption = (label, index) => {
		const badge = SIDES[label] ?? (variants ? '<b>' + labels[index] + '</b>' : '')
		const side = SIDES[label] ? ' ' + label.toLowerCase() : ''
		const mine = labels[index] === pick ? '<small>My pick</small>' : ''
		return '<p class="cap' + side + '">' + badge + text(label) + mine + '</p>'
	}
	// Variants are columns and steps or parts are rows, so the same element sits side by side across variants.
	const cells = list.map(([, ...rest]) => (journey ? rest : rest.map(cell => ['', cell])))
	// A row label is shared when every column takes the same step; otherwise each cell names its own.
	const rows = cells[0].map((_, row) => {
		const names = new Set(cells.map(column => column[row][0]))
		return names.size === 1 ? [...names][0] : null
	})
	const body =
		'<div class="table" tabindex="0" role="group" aria-label="' +
		text(title) +
		'" style="--n:' +
		list.length +
		'">' +
		list.map(([label], index) => caption(label, index)).join('') +
		rows
			.map(
				(step, row) =>
					(journey ? '<p class="step"><b>' + (row + 1) + '</b>' + text(step ?? '') + '</p>' : '') +
					cells
						.map(
							column =>
								'<div class="cell" data-row="' +
								row +
								'">' +
								(step === null ? '<p class="own">' + text(column[row][0]) + '</p>' : '') +
								column[row][1] +
								'</div>'
						)
						.join('')
			)
			.join('') +
		'</div>'
	const section = document.createElement('section')
	if (FRAME) section.style.setProperty('--gap', FRAME.viewport < 640 ? '8px' : '12px')
	section.innerHTML =
		'<header><b>' +
		no +
		'</b><h2>' +
		text(title) +
		'</h2>' +
		(note ? '<small>' + text(note) + '</small>' : '') +
		'</header>' +
		body
	// Columns never shrink a mock below half its drawn width; past that the whole table scrolls sideways as one.
	const table = section.querySelector('.table')
	const widths = [...table.querySelectorAll('.draw')].map(mock => Number(mock.dataset.w))
	if (widths.length) table.style.setProperty('--w', Math.max(...widths) + 'px')
	// Variants compare one change at a time, so a shared row shows the same elements and data in the same order.
	if (variants)
		rows.forEach((step, row) => {
			if (step === null) return
			// Labels unique to one variant are fine; a row that mostly differs compares different things.
			const words = cells.map(column => {
				const probe = document.createElement('template')
				probe.innerHTML = column[row][1]
				const walker = document.createTreeWalker(probe.content, NodeFilter.SHOW_TEXT)
				let words = ''
				while (walker.nextNode()) words += ' ' + walker.currentNode.data
				return new Set(words.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
			})
			const shared = [...words[0]].filter(word => words.every(set => set.has(word))).length
			const all = new Set(words.flatMap(set => [...set])).size
			if (all && shared / all < 0.6)
				console.warn(
					no +
						(journey ? ' row ' + (row + 1) : '') +
						': variants show different content; keep the same elements, data and order'
				)
		})
	if (FRAME) {
		if (labels.filter(label => label === FRAME.choice).length !== 1) throw Error('Expected one accepted column')
		if (FRAME.step > steps) throw Error('Missing accepted frame')
		const index = (FRAME.step - 1) * list.length + labels.indexOf(FRAME.choice)
		const frames = section.querySelectorAll('.crop')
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
