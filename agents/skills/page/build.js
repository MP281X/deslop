// Builds a chat page from plain HTML on stdin and checks it in a browser at every width it is read at.
//   node build.js <out.html> [--from N] <<'HTML'      prints the height for html_render and the next free number
//   node build.js <out.html> --ink <<'PASTE'          draws a pasted answer's ink back on that page and prints the pictures
import {existsSync, readFileSync, writeFileSync} from 'node:fs'
import {extname, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

import {openBrowser} from '../../../tools/proof/browser.js'

// The iPhone folded and open, and the desktop.
const WIDTHS = Object.entries({folded: 382, open: 629, wide: 744})
const TYPES = {'.gif': 'gif', '.jpeg': 'jpeg', '.jpg': 'jpeg', '.png': 'png', '.svg': 'svg+xml', '.webp': 'webp'}
// Stands in for the variables T3 sets on the real page.
const THEME = `:root{--background:#0a0a0a;--foreground:#f5f5f5;--border:#262626;--muted-foreground:#818181;--warning:#fe9a00;--destructive:#fb414a;--success:#10b981;--font-sans:sans-serif;--font-mono:monospace}html{background:#0a0a0a;padding:8px}`

const [file, option, first = '1'] = process.argv.slice(2)
if (!file?.endsWith('.html') || (option && !['--from', '--ink'].includes(option)) || !/^[1-9]\d*$/u.test(first)) {
	console.error('Use: node build.js <out.html> [--from N | --ink] with the HTML or the pasted answer on stdin')
	process.exit(1)
}
const out = resolve(file)
const own = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const input = readFileSync(0, 'utf8')

const browser = await openBrowser([])
const wrong = new Set()
browser.listeners.add(({method, params}) => {
	if (method === 'Runtime.exceptionThrown') {
		wrong.add(params.exceptionDetails.exception?.description ?? 'The page failed')
	}
})

async function open(width) {
	await browser.page('Emulation.setDeviceMetricsOverride', {deviceScaleFactor: 2, height: 1, mobile: false, width})
	const loaded = new Promise(resolve => {
		browser.listeners.add(({method}) => {
			if (method === 'Page.loadEventFired') resolve()
		})
	})
	await browser.page('Page.navigate', {url: pathToFileURL(out).href})
	await loaded
	await ask(`document.head.insertAdjacentHTML('afterbegin', ${JSON.stringify(`<style>${THEME}</style>`)})`)
}
async function ask(expression) {
	const {exceptionDetails, result} = await browser.page('Runtime.evaluate', {expression, returnByValue: true})
	if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
	return result.value
}
async function picture(path, clip) {
	const {data} = await browser.page('Page.captureScreenshot', {captureBeyondViewport: true, clip: {...clip, scale: 1}})
	writeFileSync(path, data, 'base64')
	return path
}

if (option === '--ink') {
	const drawings = [...input.matchAll(/^\s*(\d+) drawing (\d+):((?:[\w-]{3})+(?:\.(?:[\w-]{3})+)*)\s*$/gmu)]
	if (drawings.length === 0) wrong.add('No line like "3 drawing 366:…" in the pasted answer')
	for (const [, number, width, ink] of drawings) {
		await open(Number(width) + 16)
		const clip = await ask(`redraw(${number}, ${JSON.stringify(ink)})`)
		if (clip) console.log(await picture(out.replace(/\.html$/u, `-ink-${number}.png`), clip))
		else wrong.add(`This page has no block ${number} to draw on: use the page it was copied from`)
	}
} else {
	const body = input
		// These hold no content, so a missing or self-closing end tag must not swallow what follows.
		.replaceAll(/<(bar|chart|proceed)\b((?:"[^"]*"|[^>"])*?)\/?>(?:\s*<\/\1>)?/gu, '<$1$2></$1>')
		.replaceAll(/(<img\b[^>]*\ssrc=")(\/[^"]+)"/gu, (tag, before, path) => {
			const type = TYPES[extname(path).toLowerCase()]
			if (type && existsSync(path)) return `${before}data:image/${type};base64,${readFileSync(path, 'base64')}"`
			wrong.add(`No picture at ${path}: use an existing ${Object.keys(TYPES).join(', ')}`)
			return tag
		})
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><style>${own('page.css')}</style></head><main>${body}</main><footer><button id="copy">Copy</button></footer><script>const FIRST=${first}\n${own('view.js')}</script></html>`
	writeFileSync(out, html)
	const looks = []
	let height = 0
	let next
	for (const [name, width] of WIDTHS) {
		await open(width)
		const page = await ask('report()')
		for (const fault of page.faults) wrong.add(fault)
		height = Math.max(height, page.height)
		next = page.next
		looks.push(await picture(out.replace(/\.html$/u, `-${name}.png`), {height: page.height, width, x: 0, y: 0}))
	}
	if (wrong.size === 0) console.log(`height ${height}\nlook ${looks.join(' ')}\nnext --from ${next}`)
}
await browser.close()
if (wrong.size > 0) {
	console.error([...wrong].join('\n'))
	process.exitCode = 1
}
