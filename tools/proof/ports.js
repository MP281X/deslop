// The ports every proof server listens on. A server started outside 20000–29999, on 20219 (the installed Deploy's Caddy), on an installed app's data or on a copy of its live addresses refuses to start (packages/runtime/src/server/scratch.ts).
import {createServer} from 'node:net'

// A free port, tried rather than read, so a busy machine's other servers never collide with a run.
export function freePort() {
	const port = 20_000 + Math.floor(Math.random() * 10_000)
	if (port === 20_219) return freePort()
	return new Promise((done, fail) => {
		const server = createServer()
		server.once('error', fail)
		server.listen(port, '127.0.0.1', () => server.close(() => done(port)))
	}).catch(freePort)
}
