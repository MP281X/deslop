// Starts generated apps and asks each for the parts it was made with, and for none it wasn't: the page, the socket the page and the iPhone app read, and the starter tool with its picture.
// Usage, after a build: node tools/proof/parts.js <app>:<part,...> ...
import {openTools, startServer} from './servers.js'

// Whether the RPC socket every client uses opens.
function socketOpens(url) {
	return new Promise(done => {
		const socket = new WebSocket(`${url.replace('http', 'ws')}/api/rpc`)
		const late = setTimeout(() => done(false), 10_000)
		socket.onopen = () => done(true)
		socket.onerror = () => done(false)
		socket.onclose = () => clearTimeout(late)
	})
}

async function status(url) {
	return (await fetch(url, {signal: AbortSignal.timeout(10_000)})).status
}

// The page, the widget snapshot and the socket the page and the iPhone app read.
async function screenFaults(url, parts) {
	const [page, widget, socket] = await Promise.all([status(url), status(`${url}/api/widget`), socketOpens(url)])
	return [
		page !== (parts.has('web') ? 200 : 404) && `its page answers ${page}`,
		widget !== (parts.has('iphone') ? 200 : 404) && `its widget answers ${widget}`,
		socket !== (parts.has('web') || parts.has('iphone')) && `its socket ${socket ? 'opens' : 'does not open'}`
	]
}

// The starter tool, and its picture of an answer that leaves the first item out.
async function toolFaults(server) {
	const rpc = await openTools(server)
	const {result} = await rpc('tools/call', {arguments: {}, name: 'list_items'})
	const [first, ...items] = result.structuredContent.items
	const view = await rpc('tools/call', {arguments: {result: {items}}, name: 'list_items_view'})
	const drawn = JSON.stringify(view)
	const told = items.every(item => drawn.includes(item.name)) && !drawn.includes(first.name)
	return [!told && 'its picture draws other items than the answer']
}

async function faultsOf(argument) {
	const [app, names] = argument.split(':')
	const parts = new Set(names.split(','))
	const server = await startServer(app)
	const faults = []
	try {
		faults.push(...(await screenFaults(server.url, parts)))
		if (parts.has('mcp')) faults.push(...(await toolFaults(server)))
		else faults.push((await status(`${server.url}/mcp`)) !== 404 && 'it has tools')
	} finally {
		const code = await server.stop()
		faults.push(code !== 0 && `it stops with ${code ?? 'a kill'}`)
	}
	return faults.filter(Boolean).map(fault => `${app}: ${fault}`)
}

const faults = (
	await Promise.all(process.argv.slice(2).map(argument => faultsOf(argument).catch(error => [error.message])))
).flat()
for (const fault of faults) console.error(fault)
process.exit(faults.length > 0 ? 1 : 0)
