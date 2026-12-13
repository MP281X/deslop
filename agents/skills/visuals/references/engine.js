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
		'<div class="frame" style="aspect-ratio:' +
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
		'</header><div class="rail' +
		(n > 2 && (!journey || n > 3) ? ' flow' : '') +
		'" role="group" aria-label="' +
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
	if (count <= 2) rail.classList.remove('flow')
	if (rail.classList.contains('flow')) {
		new ResizeObserver(() => (rail.tabIndex = rail.scrollWidth > rail.clientWidth + 1 ? 0 : -1)).observe(rail)
		rail.onkeydown = e => {
			if (e.target !== rail) return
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
