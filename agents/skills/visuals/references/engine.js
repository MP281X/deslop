const root = document.querySelector('main')
if (!getComputedStyle(document.documentElement).getPropertyValue('--foreground').trim())
	document.documentElement.classList.add('file')
const text = s =>
	String(s ?? '')
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('"', '&quot;')
const svg = (d, fill = 'none') =>
	'<svg aria-hidden="true" viewBox="0 0 24 24" fill="' +
	fill +
	'" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="' +
	d +
	'"/></svg>'
const check = svg('M4 13l5 5L20 6'),
	historyIcon = svg('M3 11a9 9 0 1 1 2.6 7M3 5v6h6M12 7v5l3 2')
const playIcon = svg('M6 4Q6 2 8 3L21 11Q23 12 21 13L8 21Q6 22 6 20Z', 'currentColor'),
	pauseIcon = svg('M5 4h4v16H5zM15 4h4v16h-4z', 'currentColor')
function frame(w, h, html, ...marks) {
	if (![w, h].every(x => Number.isFinite(x) && x > 0)) throw Error('Invalid frame size')
	let lines = marks
		.map(([tone, x, y, a, b]) => {
			if (
				![x, y, a, b].every(Number.isFinite) ||
				!['old', 'new', 'change', 'tap'].includes(tone) ||
				x < 0 ||
				y < 0 ||
				a <= 0 ||
				b <= 0 ||
				x + a > w ||
				y + b > h
			)
				throw Error('Mark outside frame')
			const rect =
				'<rect x="' + x + '" y="' + y + '" width="' + a + '" height="' + b + '" rx="' + Math.min(a / 5, b / 5, 8) + '"'
			return rect + ' class="keyline"/>' + rect + ' stroke="var(--' + tone + ')"/>'
		})
		.join('')
	return (
		'<div class="frame"' +
		(w > h && w >= 640 ? ' data-land' : '') +
		' data-w="' +
		w +
		'" style="aspect-ratio:' +
		w +
		'/' +
		h +
		'">' +
		html +
		(lines ? '<svg class="mark" aria-hidden="true" viewBox="0 0 ' + w + ' ' + h + '">' + lines + '</svg>' : '') +
		'</div>'
	)
}
function media(key, alt, w, h, poster, ...marks) {
	const file = files[key],
		label = text(alt)
	if (!file || (poster && !files[poster])) throw Error('Missing media')
	return frame(
		w,
		h,
		poster
			? '<video muted playsinline preload="none" poster="' +
					files[poster] +
					'" aria-label="' +
					label +
					'" src="' +
					file +
					'"></video>'
			: '<img alt="' + label + '" src="' + file + '">',
		...marks
	)
}
const image = (key, alt) => {
	if (!files[key]) throw Error('Missing media')
	return '<img alt="' + text(alt) + '" src="' + files[key] + '">'
}
// A mock or capture at its real size, scaled into its frame. A crop [x, y, w, h] zooms into that region; marks use page coordinates.
function page(w, h, html, crop, ...marks) {
	const [x, y, cw, ch] = crop || [0, 0, w, h]
	if (x < 0 || y < 0 || cw <= 0 || ch <= 0 || x + cw > w || y + ch > h) throw Error('Crop outside page')
	// Marks stay clear of the frame's rounded clip.
	const pad = Math.max(2, cw / 160)
	const inside = marks
		.map(([tone, mx, my, mw, mh]) => {
			const l = Math.max(mx, x + pad),
				t = Math.max(my, y + pad),
				r = Math.min(mx + mw, x + cw - pad),
				b = Math.min(my + mh, y + ch - pad)
			return r > l && b > t ? [tone, l - x, t - y, r - l, b - t] : null
		})
		.filter(Boolean)
	return frame(
		cw,
		ch,
		'<div class="page" data-c="' + [x, y, cw] + '" style="width:' + w + 'px;height:' + h + 'px">' + html + '</div>',
		...inside
	)
}
function fitPage(el) {
	const [x, y, w] = el.dataset.c.split(',').map(Number)
	const fit = () =>
		(el.style.transform = 'scale(' + el.parentElement.clientWidth / w + ') translate(' + -x + 'px,' + -y + 'px)')
	new ResizeObserver(fit).observe(el.parentElement)
	fit()
}
// Portrait frames stay at least this wide; fewer fit side by side and the rest are one swipe away.
const LEGIBLE = 300
let cursor = 0
function letter(i) {
	let s = ''
	do {
		s = String.fromCharCode(65 + (i % 26)) + s
		i = Math.floor(i / 26) - 1
	} while (i >= 0)
	return s
}
// The author shuffles blind options once, retaining the mapping across previews and handoff.
const selected = new URLSearchParams(location.search).get('v')?.split(',') ?? []
function panel(title, columns, {journey = false, meta = '', seconds = 0, blind = false} = {}) {
	let list = columns.slice().sort((a, b) => (a[0] === 'Before') - (b[0] === 'Before'))
	const s = document.createElement('section'),
		n = list.length
	if (!n || list.some(c => c.length !== list[0].length || c.length < 2)) throw Error('Unmatched steps')
	const variants = !journey && list.filter(([k]) => k !== 'Before' && k !== 'After').length > 1
	const no = FIRST + cursor++
	if (cursor > COUNT) throw Error('Section count exceeds the allocated range')
	s.id = 'section-' + no
	let alt = 0
	const handoff = selected.filter(key => key.match(/^\d+/)?.[0] === String(no))
	if (selected.length && !handoff.length) return
	const rows = list
		.map(([label, ...cells], i) => {
			const option = variants && label !== 'After' && label !== 'Before' ? letter(alt++) : ''
			if (handoff.length && !handoff.includes(String(no)) && !(option && handoff.includes(no + option))) return ''
			const cap = label === 'After' ? check : label === 'Before' ? historyIcon : option ? '<b>' + option + '</b>' : ''
			if (option && blind) label = ''
			return (
				'<figure>' +
				(label || cap
					? '<figcaption class="' +
						(label === 'After' ? 'after' : '') +
						'">' +
						cap +
						'<span>' +
						text(label) +
						'</span></figcaption>'
					: '') +
				cells.join('') +
				'</figure>'
			)
		})
		.join('')
	s.innerHTML =
		'<header><h2><span class="no">' +
		no +
		'</span>' +
		text(title) +
		'</h2>' +
		(meta ? '<small>' + text(meta) + '</small>' : '') +
		(seconds ? '<button type="button" class="play"></button>' : '') +
		'</header><div class="rail" role="group" aria-label="' +
		text(title) +
		'" data-n="' +
		n +
		'" style="--n:' +
		n +
		'">' +
		rows +
		'</div>'
	root.append(s)
	if (journey) s.classList.add('journey')
	const count = s.querySelectorAll(':scope > .rail > figure').length
	if (!count) throw Error('No matching alternative')
	const anchored = s.querySelectorAll('[data-outline]')
	if (anchored.length) anchorMarks(anchored)
	const rail = s.querySelector('.rail')
	rail.style.setProperty('--n', count)
	rail.style.setProperty('--rows', list[0].length)
	rail.dataset.n = count
	s.querySelectorAll('.page').forEach(fitPage)
	// Landscape frames stack full width, one alternative per row, so a whole desktop page stays readable.
	if (s.querySelector('.frame[data-land]')) {
		s.classList.add('land')
		rail.style.setProperty('--steps', list[0].length - 1)
	} else {
		rail.classList.add('flow')
		const widest = Math.max(...[...rail.querySelectorAll('.frame')].map(f => +f.dataset.w))
		const least = Math.min(LEGIBLE, widest)
		// The section's width doesn't depend on the rail, so resizing the rail can't loop the observer.
		const fit = () => {
			const gap = parseFloat(getComputedStyle(rail).columnGap) || 0,
				room = s.clientWidth + gap
			let show = count
			while (show > 1 && room / (show + (show < count ? 0.18 : 0)) - gap < least) show--
			rail.style.setProperty('--show', show)
			rail.style.setProperty('--pk', show < count ? 0.18 : 0)
			// When everything fits, frames grow to at most a quarter past their real size.
			rail.style.maxWidth = show === count ? count * widest * 1.25 + gap * (count - 1) + 'px' : ''
			rail.tabIndex = show < count ? 0 : -1
		}
		new ResizeObserver(fit).observe(s)
		fit()
		rail.onkeydown = e => {
			if (e.target !== rail || rail.children.length < 2) return
			let d = {ArrowLeft: -1, ArrowRight: 1, Home: -n, End: n}[e.key]
			if (!d) return
			e.preventDefault()
			rail.scrollBy({left: d * (rail.children[1].offsetLeft - rail.children[0].offsetLeft)})
		}
	}
	if (seconds) sync(s, title, seconds)
	return s
}
function sync(section, title, seconds) {
	const videos = [...section.querySelectorAll('video')],
		btn = section.querySelector('button.play')
	if (!videos.length) throw Error('Missing recording')
	const label = running => {
		btn.innerHTML =
			(running ? pauseIcon : playIcon) + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
		btn.setAttribute('aria-label', (running ? 'Pause ' : 'Play ') + title)
	}
	const stop = () => {
		videos.forEach(v => v.pause())
		label(false)
	}
	btn.onclick = async () => {
		if (videos.some(v => !v.paused)) return stop()
		const t = videos[0].ended ? 0 : videos[0].currentTime
		label(true)
		try {
			await Promise.all(
				videos.map(v => {
					v.currentTime = t
					v.muted = true
					return v.play()
				})
			)
		} catch {
			stop()
			btn.textContent = 'Retry'
		}
	}
	videos[0].onended = stop
	label(false)
}

// Use the real target box for mockups. Recorded pixels still use source coordinates.
function anchorMarks(nodes) {
	for (const el of nodes) {
		const tone = el.dataset.outline
		if (!['old', 'new', 'change', 'tap'].includes(tone)) throw Error('Unknown outline')
		if (el.matches('input,img,video,select,textarea')) throw Error('Mark a fitted wrapper around a replaced element')
		el.insertAdjacentHTML(
			'beforeend',
			'<svg aria-hidden="true" class="mark anchor" style="color:var(--' +
				tone +
				')"><rect class="keyline"/><rect stroke="currentColor"/></svg>'
		)
	}
}
