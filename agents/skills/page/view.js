// Runs in the page: turns the tags of SKILL.md into numbered blocks, then handles picking, drawing and copying.
const ICONS = {
	ai: '<path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>',
	bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 8H4c0-1 2-2 2-8M10 21h4"/>',
	clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
	code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>',
	data: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
	file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5"/>',
	lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
	mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
	ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
	phone: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18h2"/>',
	server:
		'<rect x="4" y="3" width="16" height="7" rx="2"/><rect x="4" y="14" width="16" height="7" rx="2"/><path d="M8 6.5h.01M8 17.5h.01"/>',
	stop: '<path d="M6 6l12 12M18 6L6 18"/>',
	sync: '<path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5"/>',
	train: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M9 17l-2 4M15 17l2 4"/>',
	user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
	web: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9h18"/>'
}
const TAGS = [
	'after',
	'bar',
	'before',
	'chart',
	'choice',
	'note',
	'proceed',
	'row',
	'screen',
	'step',
	'tile',
	'track',
	'tree'
]
const SVG = 'http://www.w3.org/2000/svg'
const faults = []
const all = (selector, inside = document) => [...inside.querySelectorAll(selector)]

function make(tag, name, ...children) {
	const element = document.createElement(tag)
	if (name) element.className = name
	element.append(...children)
	return element
}
// `new` marks what the agent changed, `bad` what is wrong.
function marked(from, to) {
	to.classList.toggle('new', from.hasAttribute('new'))
	to.classList.toggle('no', from.hasAttribute('bad'))
	return to
}
// The element and the same tags right after it, which share one row of steps or one scale of bars.
function run(element) {
	const found = [element]
	while (found.at(-1).nextElementSibling?.localName === element.localName) found.push(found.at(-1).nextElementSibling)
	return found
}
function amount(text) {
	const value = Number.parseFloat(text.replaceAll(',', ''))
	if (value >= 0) return value
	faults.push(`"${text}" must start with a number from 0 up`)
	return 0
}

function readTile(tile) {
	const label = tile.getAttribute('label')
	const value = make('b', tile.hasAttribute('bad') ? 'no' : '', ...tile.childNodes)
	const box = make('div', 'tile', ...(label ? [make('small', '', label)] : []), value)
	box.classList.toggle('new', tile.hasAttribute('new'))
	tile.replaceWith(box)
}
function readRow(row) {
	const small = row.querySelector('small')
	small?.remove()
	row.replaceWith(marked(row, make('div', 'row', make('span', '', ...row.childNodes), ...(small ? [small] : []))))
}
function readSteps(first) {
	if (!first.isConnected) return
	const steps = run(first)
	const flow = make('div', 'flow')
	first.before(flow)
	for (const step of steps) {
		const icon = step.getAttribute('icon')
		const box = marked(step, make('div', 'step', ...step.childNodes))
		if (icon && !ICONS[icon]) faults.push(`No icon "${icon}": use ${Object.keys(ICONS).join(', ')}`)
		else if (icon) box.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 24 24">${ICONS[icon]}</svg>`)
		step.remove()
		flow.append(box)
	}
}
function readBars(first) {
	if (!first.isConnected) return
	const bars = run(first).map(bar => ({
		bar,
		values: ['old', 'new', 'value']
			.filter(key => bar.hasAttribute(key))
			.map(key => ({key, text: bar.getAttribute(key)}))
	}))
	const texts = bars.flatMap(({values}) => values.map(({text}) => text))
	// Only the same unit shares a scale: 5 KB is not a twentieth of 99%.
	const unit = text => text.replace(/^[\d.,\s]+/u, '')
	const top = text => Math.max(...texts.filter(other => unit(other) === unit(text)).map(amount)) || 1
	const room = Math.max(...texts.map(text => text.length)) + 2
	const box = make('div', 'bars')
	first.before(box)
	for (const {bar, values} of bars) {
		if (values.length === 0) faults.push('A <bar> needs old and new, or value')
		const lines = values.map(({key, text}) => {
			const line = make('i')
			line.style.width = `calc((100% - ${room}ch) * ${amount(text) / top(text)})`
			return make('div', key === 'new' ? 'now' : '', line, text)
		})
		box.append(make('span', '', bar.getAttribute('name') ?? ''), make('div', '', ...lines))
		bar.remove()
	}
}
// When something held, from left (0) to right (100): on="0-30 45-100", with a red dot at each of bad="31 44".
function readTracks(first) {
	if (!first.isConnected) return
	const tracks = run(first)
	const box = make('div', 'bars')
	first.before(box)
	for (const track of tracks) {
		const line = make('div', 'track')
		if (!track.getAttribute('on')?.trim())
			faults.push('A <track> needs on="0-30 45-100", from left to right in percent')
		for (const part of track.getAttribute('on')?.match(/\S+/gu) ?? []) {
			const [from, to = from] = part.split('-').map(amount)
			if (to <= from) faults.push(`"${part}" must end after it starts`)
			const piece = make('i')
			Object.assign(piece.style, {left: `${from}%`, width: `${to - from}%`})
			line.append(piece)
		}
		for (const at of track.getAttribute('bad')?.match(/\S+/gu) ?? []) {
			const dot = make('b')
			dot.style.left = `${amount(at)}%`
			line.append(dot)
		}
		box.append(make('span', '', track.getAttribute('name') ?? ''), line)
		track.remove()
	}
}
function readChart(chart) {
	const lines = ['old', 'new']
		.filter(key => chart.hasAttribute(key))
		.map(key => ({
			key,
			values: chart
				.getAttribute(key)
				.trim()
				.split(/[\s,]+/u)
				.map(amount)
		}))
	if (lines.length === 0 || lines.some(({values}) => values.length < 2)) {
		faults.push('A <chart> needs two or more numbers in new, and in old if there is one')
	}
	const top = Math.max(...lines.flatMap(({values}) => values)) || 1
	const height = value => 38 - (value / top) * 34
	const names = make('div')
	names.style.width = `${Math.max(...lines.map(({values}) => String(values.at(-1)).length))}ch`
	const paths = lines.map(({key, values}) => {
		const path = `M${values.map((value, index) => `${(index / (values.length - 1)) * 100} ${height(value)}`).join('L')}`
		const name = make('span', key === 'new' ? 'now' : '', String(values.at(-1)))
		name.style.top = `${(height(values.at(-1)) / 40) * 100}%`
		names.append(name)
		return key === 'new'
			? `<path class="fill" d="${path}V40H0Z"/><path class="now" d="${path}"/>`
			: `<path d="${path}"/>`
	})
	const box = make('div', 'chart')
	box.innerHTML = `<svg viewBox="0 0 100 40" preserveAspectRatio="none">${paths.join('')}</svg>`
	box.append(names)
	chart.replaceWith(box)
}

function readScreen(screen) {
	const name = screen.getAttribute('name')
	if (!name) faults.push('A <screen> needs a name: the app and the place in it')
	screen.replaceWith(make('div', 'screen', make('p', '', name ?? ''), ...screen.childNodes))
}
// One path a line, indented by its folder: "+" or "-" before it or at the line's start says added or removed, and what follows two spaces is a remark.
function readTree(tree) {
	const box = make('div', 'tree')
	for (const line of tree.textContent.split('\n').filter(text => text.trim())) {
		const [, before, sign, after, text] = /^(\s*)([+-]?)(\s*)(.+)$/u.exec(line.replaceAll('\t', '  ').trimEnd())
		const [path, remark] = text.split(/\s{2,}/u)
		const indent = before.length + (before ? 0 : sign.length + after.length)
		const row = make(
			'div',
			{'+': 'yes', '-': 'no'}[sign] ?? '',
			make('span', '', path),
			make('small', '', remark ?? '')
		)
		row.classList.toggle('folder', path.endsWith('/'))
		row.style.setProperty('--depth', Math.floor(indent / 2))
		box.append(row)
	}
	tree.replaceWith(box)
}
// A real screenshot; mark="left top width height" in percent rings the part that matters.
function readShot(img) {
	const shot = make('div', 'shot')
	img.replaceWith(shot)
	shot.append(img)
	const mark = img.getAttribute('mark')?.trim().split(/\s+/u).map(amount)
	if (!mark) return
	if (mark.length !== 4) faults.push('mark needs four numbers: left, top, width and height in percent')
	const ring = make('i', img.hasAttribute('bad') ? 'no' : '')
	const [left, top, width, height] = mark.map(value => `${value}%`)
	Object.assign(ring.style, {height, left, top, width})
	shot.append(ring)
}

function readCard(card, section) {
	const side = card.localName !== 'choice'
	const cards = section.querySelector('.cards') ?? section.appendChild(make('div', 'cards'))
	const id = side ? card.localName : String.fromCodePoint(65 + cards.children.length)
	const mine = card.localName === 'after' || card.hasAttribute('pick')
	const name = side ? [id === 'before' ? 'Before' : 'After'] : [make('b', '', id), card.getAttribute('name') ?? '']
	const box = make('div', mine ? 'box mine good' : 'box', ...card.childNodes)
	box.dataset.card = id
	// When every part is new the marks say nothing.
	const parts = all('.row, .tile, .step', box)
	if (parts.every(part => part.matches('.new'))) {
		for (const part of parts) part.classList.remove('new')
	}
	section.classList.toggle('sides', side)
	cards.append(make('div', 'card', make('p', mine ? 'mine' : '', ...name), box))
	card.remove()
}
// Every <h2> opens a block that holds what follows it.
function readBlocks() {
	const main = document.querySelector('main')
	let number = FIRST
	let section
	let box
	for (const node of [...main.childNodes]) {
		if (node.nodeType === Node.COMMENT_NODE || (node.nodeType === Node.TEXT_NODE && !node.data.trim())) {
			node.remove()
		} else if (node.localName === 'h2') {
			section = make('section')
			box = undefined
			node.before(section)
			section.dataset.block = number
			section.append(make('header', '', make('b', '', String(number++)), node))
			if (node.hasAttribute('approve')) {
				const pill = make('button', 'pill', 'Approve')
				pill.setAttribute('aria-pressed', 'false')
				node.after(pill)
			}
		} else if (node.localName === 'h1') {
			continue
		} else if (node.localName === 'p' && section?.children.length === 1) {
			section.append(node)
		} else if (!section) {
			faults.push('Put an <h2> before the content')
		} else if (['after', 'before', 'choice'].includes(node.localName)) {
			readCard(node, section)
		} else {
			if (!box) {
				box = section.appendChild(make('div', 'box'))
				if (!section.querySelector('.pill')) box.dataset.draw = ''
			}
			box.append(node)
		}
	}
	return number
}

for (const element of all('main *')) {
	if (element instanceof HTMLUnknownElement && !TAGS.includes(element.localName))
		faults.push(`No tag <${element.localName}>: use ${TAGS.join(', ')} or plain HTML`)
}
if (!document.querySelector('main > h1')) faults.push('Start with an <h1>')
all('tile').forEach(readTile)
all('row').forEach(readRow)
for (const note of all('note')) {
	note.replaceWith(marked(note, make('div', 'row note', make('div', '', ...note.childNodes))))
}
// A drawing keeps its own size, so its letters match the page's at every width.
for (const svg of all('main svg[viewBox]'))
	svg.style.cssText += `;display:block;max-width:100%;width:${svg.viewBox.baseVal.width}px`
all('screen').forEach(readScreen)
all('tree').forEach(readTree)
all('main img').forEach(readShot)
all('step').forEach(readSteps)
all('bar').forEach(readBars)
all('track').forEach(readTracks)
all('chart').forEach(readChart)
const ready = document.querySelector('proceed')
ready?.remove()
if (ready) {
	const go = make('button', '', 'Copy and proceed')
	go.id = 'go'
	document.querySelector('footer').append(go)
}
const next = readBlocks()
if (document.querySelector('main :is(after, before, choice)')) {
	faults.push('Put <before>, <after> and <choice> straight under their <h2>, not inside another tag')
}
for (const section of all('section')) {
	const title = section.querySelector('h2').textContent
	const cards = all('.card', section)
	const picks = all('.mine[data-card]', section).length
	section.classList.toggle('pair', cards.length === 2)
	const about = section.querySelector(':scope > p')?.textContent.trim() ?? ''
	if (!about || about.length > 110) {
		faults.push(
			`"${title}" needs one <p> under its <h2>, up to 110 letters: what this is, for someone who read nothing else`
		)
	}
	if (!section.querySelector('.box')) faults.push(`"${title}" is empty`)
	for (const box of all('.box', section)) {
		if (
			!box.querySelector('.screen, .tree, .shot, .flow, .bars, .chart, svg, pre') &&
			!section.querySelector('.pill')
		) {
			faults.push(`"${title}" is only text: show the screen, the files, the steps or the numbers`)
		}
	}
	if (cards.some(card => !card.querySelector('.box').childElementCount)) {
		faults.push(`"${title}" has an option without a picture`)
	}
	if (cards.length > 0 && picks !== 1 && !(picks === 0 && section.querySelector('h2[ask]'))) {
		faults.push(
			`"${title}" has ${picks} picks: put pick on one <choice>, or ask on its <h2> when only the user can know`
		)
	}
}

// Called by build.js.
function report() {
	const wide = all('.box, .bars > div > div, .card > p, .row, .step, .tile, h1, h2').filter(element => {
		const range = document.createRange()
		range.selectNodeContents(element)
		return range.getBoundingClientRect().right > element.getBoundingClientRect().right + 1
	})
	const found = wide.map(element => `Too wide: "${element.textContent.trim().slice(0, 40)}"`)
	if (document.documentElement.scrollWidth > innerWidth) found.push('The page scrolls sideways')
	const height = document.documentElement.scrollHeight
	if (height > 2000) found.push(`The page is ${height}px high: keep it under 2000`)
	return {faults: [...faults, ...found], height, next}
}

function refresh() {
	for (const section of all('section')) {
		const moved = all('[data-card]', section).some(card => card.matches('.good') !== card.matches('.mine'))
		section.classList.toggle('changed', moved || Boolean(section.querySelector('.ink path')))
	}
}

// Ink sits on a 512 grid over its block, so it scales with the block and packs into three letters a point.
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const EDGE = 8
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const pack = points =>
	points
		.map(([x, y]) => x * 512 + y)
		.map(point => LETTERS[point >> 12] + LETTERS[(point >> 6) & 63] + LETTERS[point & 63])
		.join('')
const unpack = code =>
	code.match(/.{3}/gu).map(letters => {
		const point = [...letters].reduce((sum, letter) => sum * 64 + LETTERS.indexOf(letter), 0)
		return [point >> 9, point & 511]
	})
// Drops the points a straight line already passes within `slack` of.
function thin(points, slack) {
	if (points.length < 3) return points
	const [start, end] = [points[0], points.at(-1)]
	const span = distance(start, end)
	let far = 0
	let split = 0
	for (const [index, point] of points.entries()) {
		const off = span
			? Math.abs((end[0] - start[0]) * (start[1] - point[1]) - (start[0] - point[0]) * (end[1] - start[1])) / span
			: distance(start, point)
		if (off > far) [far, split] = [off, index]
	}
	if (far <= slack) return [start, end]
	return [...thin(points.slice(0, split + 1), slack).slice(0, -1), ...thin(points.slice(split), slack)]
}
function curve(points) {
	const bends = points.slice(1, -1).map((point, index) => {
		const after = points[index + 2]
		return `Q${point} ${(point[0] + after[0]) / 2} ${(point[1] + after[1]) / 2}`
	})
	return `M${points[0]}${bends.join('')}L${points.at(-1)}`
}
function addPath(box) {
	let ink = box.querySelector(':scope > .ink')
	if (!ink) {
		ink = document.createElementNS(SVG, 'svg')
		ink.setAttribute('class', 'ink')
		ink.setAttribute('viewBox', '0 0 511 511')
		ink.setAttribute('preserveAspectRatio', 'none')
		box.append(ink)
	}
	return ink.appendChild(document.createElementNS(SVG, 'path'))
}
function keep(path, code) {
	path.dataset.code = code
	path.setAttribute('d', curve(unpack(code)))
}
// Called by build.js: puts copied ink back and says where the block is.
function redraw(number, codes) {
	const box = document.querySelector(`[data-block="${number}"] [data-draw]`)
	if (!box) return undefined
	for (const code of codes.split('.')) keep(addPath(box), code)
	const {height, y} = box.closest('section').getBoundingClientRect()
	return {height, width: innerWidth, x: 0, y: y + scrollY}
}

let stroke
let pen
let touch
let tap
let penAt = 0
function start(box, x, y) {
	finish()
	const {height, left, top, width} = box.getBoundingClientRect()
	const area = {height: height + EDGE * 2, left: left - EDGE, top: top - EDGE, width: width + EDGE * 2}
	stroke = {area, path: addPath(box), points: []}
	extend(x, y)
}
function extend(x, y) {
	const {area, path, points} = stroke
	const point = [Math.max(0, Math.min(area.width, x - area.left)), Math.max(0, Math.min(area.height, y - area.top))]
	if (points.length > 0 && distance(point, points.at(-1)) < 1) return
	points.push(point)
	path.setAttribute('d', curve(points.map(([u, v]) => [(u / area.width) * 511, (v / area.height) * 511])))
}
function finish() {
	if (!stroke) return
	const {area, path, points} = stroke
	const grid = thin(points, 0.7).map(([x, y]) => [
		Math.round((x / area.width) * 511),
		Math.round((y / area.height) * 511)
	])
	keep(path, pack(grid))
	stroke = undefined
	refresh()
}
function choose(card) {
	const section = card.closest('section')
	if (section.matches('.sides')) {
		for (const other of all('[data-card]', section)) other.classList.toggle('good', other === card)
	} else {
		card.classList.toggle('good')
	}
	refresh()
}
const cardAt = target => target.closest('.card')?.querySelector('[data-card]')
const boxAt = target => (target.closest('button') ? null : target.closest('[data-draw]'))

// The Pencil draws on blocks and only taps on options; fingers and mice scroll and pick.
addEventListener('pointerdown', event => {
	if (event.pointerType !== 'pen') return
	const box = boxAt(event.target)
	if (box) {
		event.preventDefault()
		start(box, event.clientX, event.clientY)
		pen = event.pointerId
	} else if (event.target.closest('.cards')) {
		event.preventDefault()
		penAt = Date.now()
		tap = {at: [event.clientX, event.clientY], card: cardAt(event.target), id: event.pointerId}
	}
})
addEventListener('pointermove', event => {
	if (event.pointerId !== pen || !stroke) return
	for (const {clientX, clientY} of event.getCoalescedEvents?.() ?? []) extend(clientX, clientY)
	extend(event.clientX, event.clientY)
})
addEventListener('pointerup', event => {
	if (event.pointerId === pen) {
		pen = undefined
		finish()
	}
	if (event.pointerId === tap?.id) {
		penAt = Date.now()
		if (tap.card && distance(tap.at, [event.clientX, event.clientY]) < 10) choose(tap.card)
		tap = undefined
	}
})
// Safari may cancel the pointer to scroll; the stylus touch then carries the same stroke on.
addEventListener('pointercancel', event => {
	if (event.pointerId === tap?.id) tap = undefined
	if (event.pointerId !== pen) return
	pen = undefined
	const cut = stroke
	setTimeout(() => {
		if (touch === undefined && stroke === cut) finish()
	}, 60)
})
const active = {passive: false}
document.addEventListener(
	'touchstart',
	event => {
		const stylus = [...event.changedTouches].find(({touchType}) => touchType === 'stylus')
		if (!stylus) return
		const box = boxAt(event.target)
		if (box || event.target.closest('.cards')) event.preventDefault()
		if (!box) return
		touch = stylus.identifier
		if (!stroke) start(box, stylus.clientX, stylus.clientY)
	},
	active
)
document.addEventListener(
	'touchmove',
	event => {
		if (stroke || event.touches.length > 1) event.preventDefault()
		const stylus = [...event.touches].find(({identifier}) => identifier === touch)
		if (stroke && stylus && pen === undefined) extend(stylus.clientX, stylus.clientY)
	},
	active
)
for (const name of ['touchcancel', 'touchend']) {
	document.addEventListener(name, event => {
		if (![...event.changedTouches].some(({identifier}) => identifier === touch)) return
		touch = undefined
		if (pen === undefined) finish()
	})
}
for (const name of ['contextmenu', 'dblclick', 'dragstart', 'gesturechange', 'gesturestart', 'selectstart']) {
	document.addEventListener(name, event => event.preventDefault(), active)
}

addEventListener('click', ({target}) => {
	const card = cardAt(target)
	if (card && Date.now() - penAt > 400) choose(card)
	if (!target.matches('.pill')) return
	const on = target.getAttribute('aria-pressed') !== 'true'
	target.setAttribute('aria-pressed', String(on))
	target.textContent = on ? 'Approved' : 'Approve'
})
for (const section of all('section')) {
	if (!section.querySelector('[data-card], [data-draw]')) continue
	const reset = make('button', 'reset')
	reset.setAttribute('aria-label', 'Reset')
	reset.innerHTML =
		'<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>'
	reset.addEventListener('click', () => {
		section.querySelector('.ink')?.remove()
		for (const card of all('[data-card]', section)) card.classList.toggle('good', card.matches('.mine'))
		refresh()
	})
	section.querySelector('header').append(reset)
}

function answer(section) {
	const number = section.dataset.block
	if (section.querySelector('.pill')) return section.querySelector('[aria-pressed="true"]') ? [`approve ${number}`] : []
	const ink = all('.ink path', section).map(({dataset}) => dataset.code)
	const width = Math.round(section.getBoundingClientRect().width)
	const drawing = ink.length > 0 ? [`${number} drawing ${width}:${ink.join('.')}`] : []
	const cards = all('[data-card]', section)
	const good = cards.filter(card => card.matches('.good')).map(({dataset}) => dataset.card)
	if (cards.length === 0 || (good.length === 0 && section.querySelector('h2[ask]'))) return drawing
	return [`${number} ${good.join(', ') || 'none'}`, ...drawing]
}
const answers = () => {
	finish()
	return all('section').flatMap(answer)
}

// Copies from a selection: a focused field makes the page jump on iPhone, and T3's frame has no clipboard access.
let copied = ''
addEventListener('beforecopy', event => event.preventDefault())
addEventListener('copy', event => {
	event.clipboardData.setData('text/plain', copied)
	event.preventDefault()
})
function copy(button, lines) {
	const name = (button.dataset.name ??= button.textContent)
	copied = lines.join('\n')
	const holder = make('pre', 'holder', copied || ' ')
	document.body.append(holder)
	getSelection().selectAllChildren(holder)
	const done = document.execCommand('copy')
	getSelection().removeAllRanges()
	holder.remove()
	button.textContent = done ? 'Copied' : 'Not copied'
	clearTimeout(button.timer)
	button.timer = setTimeout(() => {
		button.textContent = name
	}, 1500)
}
document.querySelector('#copy').addEventListener('click', event => copy(event.currentTarget, answers()))
document.querySelector('#go')?.addEventListener('click', event => copy(event.currentTarget, [...answers(), 'proceed']))
