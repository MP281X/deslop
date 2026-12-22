// Each app's main web journey for vitals.js, with the scratch data it runs on. Every run starts from the same seed; only timestamps follow the clock, so "this hour" and "upcoming" stay true.
// A journey lists its servers, the last of which the page opens; a server may seed its stopped database and ingest over HTTP once listening.
import {randomUUID} from 'node:crypto'

const DAY = 86_400_000
const HOUR = 3_600_000

// Stable ids, so every run and both builds address the same rows.
function uuid(n) {
	return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

const TOPICS = ['design', 'typography', 'agents', 'swift', 'performance', 'web']

function seedStash(db, now) {
	const tag = db.prepare('INSERT OR IGNORE INTO tags (name, definition, createdAt) VALUES (?, NULL, ?)')
	for (const name of TOPICS) tag.run(name, now - 40 * DAY)
	const note = db.prepare(
		`INSERT INTO notes (id, createdAt, requester, source, status, title, summary, text, content, url, identity, readAt, document)
		VALUES (?, ?, 'github:0', 'Website', 'ready', ?, ?, ?, ?, ?, ?, ?, ?)`
	)
	const tagged = db.prepare('INSERT INTO note_tags (noteId, tag, position) VALUES (?, ?, ?)')
	for (let index = 0; index < 40; index++) {
		const id = uuid(index + 1)
		const topic = TOPICS[index % TOPICS.length]
		const title = `Scratch save ${String(index + 1).padStart(2, '0')}: ${topic} notes worth keeping`
		const summary = `A synthetic ${topic} article saved for measurement. It has a summary long enough to wrap onto a second line in the detail pane.`
		const text = `${summary}\n\n${'Paragraph of scratch body text. '.repeat(30)}`
		note.run(
			id,
			now - index * 5 * HOUR,
			title,
			summary,
			text,
			text,
			`https://example.com/${topic}/${index + 1}`,
			`scratch:${index + 1}`,
			now - index * 5 * HOUR,
			`# ${title}\n\n${text}`
		)
		tagged.run(id, topic, 0)
		tagged.run(id, TOPICS[(index + 2) % TOPICS.length], 1)
	}
}

const PLACES = {
	MXP: {city: 'Milan', code: 'MXP', latitude: 45.63, longitude: 8.72, name: 'Milan Malpensa', timeZone: 'Europe/Rome'},
	LHR: {
		city: 'London',
		code: 'LHR',
		latitude: 51.47,
		longitude: -0.45,
		name: 'London Heathrow',
		timeZone: 'Europe/London'
	},
	CDG: {
		city: 'Paris',
		code: 'CDG',
		latitude: 49.01,
		longitude: 2.55,
		name: 'Paris Charles de Gaulle',
		timeZone: 'Europe/Paris'
	},
	VCE: {
		city: 'Venice',
		code: 'VCE',
		latitude: 45.5,
		longitude: 12.35,
		name: 'Venice Marco Polo',
		timeZone: 'Europe/Rome'
	},
	TRS: {city: 'Trieste', code: 'TRS', latitude: 45.83, longitude: 13.47, name: 'Trieste', timeZone: 'Europe/Rome'}
}

function seedTrips(db, now) {
	const insert = db.prepare(
		`INSERT INTO flights (id, airline, airlineCode, number, "from", "to", departs, arrives, boardingAt, live, travellers, mode)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'flight')`
	)
	const traveller = JSON.stringify([
		{boardingPass: false, confirmation: 'SCR4TC', name: 'Scratch Traveller', seat: '12A', status: 'confirmed'}
	])
	// Three upcoming trips of three legs and two past ones, each leg a day apart, except the third trip's first change: the same day, booked 90 minutes apart, and running 40 minutes late, so one day holds two deletable legs and a tight change.
	const trips = [
		[40, ['MXP', 'LHR'], ['LHR', 'CDG'], ['CDG', 'MXP']],
		[60, ['VCE', 'CDG'], ['CDG', 'LHR'], ['LHR', 'VCE']],
		[90, ['TRS', 'LHR'], ['LHR', 'MXP'], ['MXP', 'TRS']],
		[-60, ['MXP', 'CDG'], ['CDG', 'MXP']],
		[-120, ['VCE', 'LHR'], ['LHR', 'VCE']]
	]
	let n = 100
	for (const [offset, ...legs] of trips) {
		const day = Math.floor((now + offset * DAY) / DAY) * DAY
		const connected = offset === 90
		legs.forEach(([from, to], leg) => {
			const departs =
				connected && leg === 1 ? day + 12.5 * HOUR : day + (connected && leg > 1 ? leg - 1 : leg) * DAY + 9 * HOUR
			const late =
				connected && leg === 0
					? JSON.stringify({arrivalEstimated: departs + 2 * HOUR + 40 * 60_000, checkedAt: now, state: 'scheduled'})
					: null
			insert.run(
				uuid(++n),
				'Scratch Air',
				'SA',
				String(400 + n),
				JSON.stringify(PLACES[from]),
				JSON.stringify(PLACES[to]),
				departs,
				departs + 2 * HOUR,
				late,
				traveller
			)
		})
	}
}

// Pages are inline pictures of a fixed size, so the reader never leaves the machine.
function page(n) {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="#eee"/><text x="400" y="600" font-size="96" text-anchor="middle">${n}</text></svg>`
	return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function seedOpm(db, now) {
	const insert = db.prepare(
		'INSERT INTO chapters (series, number, title, pages, notified, revisedAt, source, postedAt) VALUES (?, ?, ?, ?, 1, NULL, ?, ?)'
	)
	for (let number = 1; number <= 30; number++) {
		insert.run(
			'manga',
			number,
			`Scratch chapter ${number}`,
			JSON.stringify(Array.from({length: 12}, (_, index) => page(index + 1))),
			'https://example.com/scratch',
			now - (31 - number) * 7 * DAY
		)
	}
	const read = db.prepare('INSERT INTO reading (series, number, done, page) VALUES (?, ?, 1, 11)')
	for (let number = 1; number <= 20; number++) read.run('manga', number)
}

function seedGateway(db, now) {
	const member = db.prepare(
		'INSERT INTO members (id, name, fullName, since, status, tailnet, requestedAt) VALUES (?, ?, ?, ?, ?, 0, ?)'
	)
	const names = ['ada', 'grace', 'linus', 'margaret', 'ken', 'barbara', 'dennis', 'frances']
	names.forEach((name, index) => {
		const waiting = index < 3
		member.run(
			`github:${1000 + index}`,
			name,
			`${name[0].toUpperCase()}${name.slice(1)} Scratch`,
			waiting ? null : now - (index + 1) * 30 * DAY,
			waiting ? 'Waiting' : 'Allowed',
			waiting ? now - (index + 1) * HOUR : null
		)
	})
	const session = db.prepare(
		'INSERT INTO cookie_sessions (id, userId, address, browser, createdAt, lastSeenAt, lastActivityAt) VALUES (?, ?, ?, ?, ?, ?, ?)'
	)
	const browsers = [
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
		'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
		'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0'
	]
	for (let index = 0; index < 8; index++) {
		session.run(
			`scratch-session-${index}`,
			'github:0',
			`192.0.2.${10 + index}`,
			browsers[index % browsers.length],
			now - (index + 1) * DAY,
			now - index * HOUR,
			now - index * HOUR
		)
	}
	const minute = db.prepare('INSERT INTO session_requests (sessionId, minute, allowed, denied) VALUES (?, ?, ?, ?)')
	for (let index = 0; index < 8; index++) {
		for (let step = 0; step < 24; step++)
			minute.run(
				`scratch-session-${index}`,
				Math.floor((now - step * HOUR) / 60_000),
				10 + ((step * 7 + index) % 30),
				step % 5 === 0 ? 2 : 0
			)
	}
}

// An invented tailnet of one person and two devices, so no real device or login reaches a capture.
function gatewayTools() {
	const peer = (name, os) => ({DNSName: `${name}.example.ts.net.`, InNetworkMap: true, OS: os, Online: true, UserID: 1})
	const status = {
		BackendState: 'Running',
		Peer: {laptop: peer('scratch-laptop', 'macOS'), phone: peer('scratch-phone', 'iOS')},
		Self: {DNSName: 'scratch.example.ts.net.', UserID: 1},
		User: {1: {DisplayName: 'Scratch Owner', ID: 1, LoginName: 'scratch@example.com'}}
	}
	return {tailscale: `process.stdout.write(${JSON.stringify(JSON.stringify(status))})`}
}

// Deploy reads the machine through these commands; each run answers them with the same invented apps, so both builds list the same inventory on any host, and no real unit, process or workload name reaches a capture.
const SCRATCH_APPS = [
	'atlas',
	'beacon',
	'cedar',
	'delta',
	'ember',
	'fjord',
	'grove',
	'harbor',
	'iris',
	'juniper',
	'kestrel',
	'lumen',
	'meadow',
	'nimbus',
	'orchid',
	'pylon',
	'quartz',
	'ridge',
	'sable',
	'tundra',
	'umber',
	'vale',
	'willow',
	'yarrow'
]

function deployTools(now) {
	const started = Math.floor(now / 1000) - 3 * 86_400
	const systemctl = `
const args = process.argv.slice(2)
const user = args.includes('--user')
const apps = ${JSON.stringify(SCRATCH_APPS)}
const units = user
	? apps.map(name => ({unit: 'deslop-' + name + '.service', active: 'active', sub: 'running', description: 'Scratch ' + name}))
	: ['cron', 'ssh', 'systemd-journald'].map(name => ({unit: name + '.service', active: 'active', sub: 'running', description: name}))
const names = args.slice(args.indexOf('--') + 1)
const show = fields => names.map(id => fields(id).join('\\n')).join('\\n\\n') + '\\n'
if (args.includes('list-units')) process.stdout.write(JSON.stringify(units))
else if (args.includes('list-timers')) process.stdout.write('[]')
else if (args.some(arg => arg.includes('LoadState')))
	process.stdout.write(show(id => ['Id=' + id, 'LoadState=loaded', 'Slice=deslop.slice', 'TriggeredBy=', 'Type=simple']))
else if (args.some(arg => arg.includes('FragmentPath')))
	process.stdout.write(show(id => ['Id=' + id, 'FragmentPath=/scratch/' + id, 'ActiveEnterTimestamp=@${started}']))
`
	return {
		docker: '',
		// A followed journal stays open with nothing new, as a quiet machine's does.
		journalctl: `if (process.argv.some(arg => arg === '--follow' || arg === '-f')) setInterval(() => {}, 2 ** 30)`,
		ss: '',
		systemctl,
		tailscale: `process.stdout.write(process.argv.includes('serve') ? '{}' : ${JSON.stringify(
			JSON.stringify({
				BackendState: 'Running',
				Self: {
					DNSName: 'scratch.example.ts.net.',
					HostName: 'scratch',
					OS: 'linux',
					Online: true,
					TailscaleIPs: ['100.64.0.1']
				}
			})
		)})`
	}
}

// The last hour of the scratch apps' usage, a reading a minute, so every Apps row draws its CPU and RAM sparks as on a busy machine.
function seedDeploy(db, now) {
	const step = 60_000
	const machine = db.prepare(
		`INSERT INTO samples (step, since, time, cpu, memoryTotal, memoryUsed, storageUsed, appsCoverage, cpuCoverage, memoryCoverage, storageCoverage)
		VALUES (?, ?, ?, ?, 64e9, ?, NULL, ?, ?, ?, 0)`
	)
	const app = db.prepare(
		'INSERT INTO app_samples (step, since, app, cpu, memory, cpuCoverage) VALUES (?, ?, ?, ?, ?, ?)'
	)
	for (let minute = 60; minute >= 1; minute--) {
		const since = (Math.floor(now / step) - minute) * step
		machine.run(step, since, since + step - 1000, 20 + (minute % 7), 24e9 + minute * 1e7, step, step, step)
		SCRATCH_APPS.forEach((name, index) => {
			app.run(
				step,
				since,
				`service:user:deslop-${name}.service`,
				((index * 3 + minute) % 17) * 2.5,
				(1 + index / 8 + (minute % 9) / 10) * 1e9,
				step
			)
		})
	}
}

// OTLP/JSON traces from four services, posted once the server listens so they land in the current hour.
async function ingestScope(base) {
	const now = Date.now()
	const services = ['stash', 'trips', 'deploy', 'opm']
	const resourceSpans = services.map((service, s) => ({
		resource: {attributes: [{key: 'service.name', value: {stringValue: `@deslop/${service}`}}]},
		scopeSpans: [
			{
				scope: {name: 'scratch'},
				spans: Array.from({length: 30}, (_, t) => {
					const traceId = randomUUID().replaceAll('-', '')
					const start = (now - (t + 1) * 60_000 - s * 1000) * 1e6
					const operation = ['notes.list', 'board.read', 'inventory.list', 'chapters.read'][s]
					return [0, 1, 2, 3].map(depth => ({
						endTimeUnixNano: String(start + (120 - depth * 20 + (t % 7) * 15) * 1e6),
						kind: depth === 0 ? 2 : 1,
						name: depth === 0 ? `RPC ${operation}` : `${operation}.step${depth}`,
						parentSpanId:
							depth === 0 ? undefined : `${String(s)}${String(t).padStart(2, '0')}${depth - 1}`.padStart(16, '0'),
						spanId: `${String(s)}${String(t).padStart(2, '0')}${depth}`.padStart(16, '0'),
						startTimeUnixNano: String(start + depth * 5e6),
						// Every ninth run fails at its deepest step, with why, what it called and the lines it wrote, as a real failure reads.
						...(failing(t, depth) && {
							attributes: [
								{key: 'upstream', value: {stringValue: 'origin'}},
								{key: 'attempt', value: {intValue: '2'}}
							]
						}),
						status: failing(t, depth) ? {code: 2, message: 'Upstream answered 502'} : {code: 1},
						traceId
					}))
				}).flat()
			}
		]
	}))
	const resourceLogs = resourceSpans.map(resource => ({
		resource: resource.resource,
		scopeLogs: [
			{
				scope: {name: 'scratch'},
				logRecords: resource.scopeSpans[0].spans
					.filter(span => span.status.code === 2)
					.flatMap(span => [
						{
							body: {stringValue: 'retrying after 800 ms'},
							severityNumber: 13,
							severityText: 'WARN',
							spanId: span.spanId,
							timeUnixNano: span.startTimeUnixNano,
							traceId: span.traceId
						},
						{
							body: {stringValue: 'upstream closed the stream'},
							severityNumber: 17,
							severityText: 'ERROR',
							spanId: span.spanId,
							timeUnixNano: span.endTimeUnixNano,
							traceId: span.traceId
						}
					])
			}
		]
	}))
	for (const [path, body] of [
		['traces', {resourceSpans}],
		['logs', {resourceLogs}]
	]) {
		const response = await fetch(`${base}/v1/${path}`, {
			body: JSON.stringify(body),
			headers: {'content-type': 'application/json'},
			method: 'POST'
		})
		if (!response.ok) throw new Error(`Scope refused the scratch ${path}: ${response.status} ${await response.text()}`)
	}
}

function failing(run, depth) {
	return run % 9 === 0 && depth === 3
}

// Steps with `result` add the time from their input to what they wait for to the run's time to result; `folded: true` runs a step only below 700 px, where the shell shows one column.
const allowAda = 'button:is([aria-label="Allow @ada"], [aria-label="Approve @ada"])'

export const journeys = {
	deploy: {
		name: 'Open a service, then another',
		servers: [{app: 'deploy', seed: seedDeploy, tools: deployTools}],
		steps: [
			{label: 'services', wait: 'fjord'},
			{click: 'fjord', label: 'open fjord', result: true, until: '~peak 2.4\u00a0GB'},
			{click: 'willow', label: 'open willow', result: true, until: '~peak 4.5\u00a0GB'}
		]
	},
	gateway: {
		name: 'Allow a waiting request',
		// Match the same request on both sides of the action’s rename.
		servers: [{app: 'gateway', seed: seedGateway, tools: gatewayTools}],
		steps: [
			{label: 'requests', wait: allowAda},
			{click: allowAda, label: 'approve', gone: allowAda, result: true}
		]
	},
	opm: {
		name: 'Open the next unread chapter',
		servers: [{app: 'opm', seed: seedOpm}],
		steps: [
			{label: 'library', wait: '~Scratch chapter 21'},
			{click: '~Scratch chapter 21', label: 'open', result: true, until: 'img[src^="data:"]'}
		]
	},
	portfolio: {
		name: 'Open the CV from the profile',
		servers: [{app: 'portfolio'}],
		steps: [
			// The no-script fallback also names every job and stays laid out (hidden) until the app renders, so targets are the app's own elements under #root.
			{label: 'profile', wait: '#root .portfolio-presence button'},
			{click: '#root a[href="/cv"]', label: 'open CV', result: true, until: '#root .portfolio-cv'}
		]
	},
	scope: {
		name: 'Open a failing route, then another',
		servers: [{app: 'scope', ingest: ingestScope}],
		steps: [
			{label: 'overview', wait: '~RPC board.read'},
			{click: '~RPC board.read', label: 'open board.read', result: true, until: '~board.read.step3'},
			// Folded, the run stands alone: Back leads to its route's runs, then to the overview.
			{click: '[data-back]', folded: true, label: 'back to runs', until: 'Back to Scope'},
			{click: '[data-back]', folded: true, label: 'back to overview', until: '~RPC chapters.read'},
			{click: '~RPC chapters.read', label: 'open chapters.read', result: true, until: '~chapters.read.step3'}
		]
	},
	stash: {
		name: 'Open a save and delete it',
		servers: [{app: 'stash', seed: seedStash}],
		steps: [
			{label: 'list', wait: 'Scratch save 01: design notes worth keeping'},
			{click: 'Scratch save 02: typography notes worth keeping', label: 'open'},
			{click: 'Delete', label: 'delete'},
			{
				click: 'dialog button:last-child',
				gone: 'Scratch save 02: typography notes worth keeping',
				label: 'confirm',
				result: true
			}
		]
	},
	trips: {
		name: 'Open a trip and delete its flight',
		servers: [{app: 'trips', seed: seedTrips}],
		steps: [
			{label: 'trips', wait: 'a[aria-label*="London to Venice"]'},
			{click: 'a[aria-label*="London to Venice"]', label: 'open trip'},
			{click: 'More for SA 506', label: 'menu'},
			{click: '~Delete SA 506', label: 'delete'},
			{click: 'dialog button:last-child', gone: 'a[aria-label*="London to Venice"]', label: 'confirm', result: true}
		]
	}
}
