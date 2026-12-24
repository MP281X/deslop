// Each app's main web journey for vitals.js, with the scratch data it runs on. Every run starts from the same seed; only timestamps follow the clock, so "this hour" and "upcoming" stay true.
// A journey lists its servers, the last of which the page opens; a server may seed its stopped database and files and ingest over HTTP once listening.
import {randomUUID} from 'node:crypto'
import {mkdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {crc32, deflateSync} from 'node:zlib'

const DAY = 86_400_000
const HOUR = 3_600_000

// Stable ids, so every run and both builds address the same rows.
function uuid(n) {
	return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

const TOPICS = ['design', 'typography', 'agents', 'swift', 'performance', 'web']

// A stand-in picture as heavy as a saved one, about 85 KB: a flat colour of its own over a band of grain, 720 by 900.
function picture(index) {
	const width = 720
	const rows = Buffer.alloc((width + 1) * 900, 0)
	let grain = index + 1
	for (let at = (width + 1) * 640; at < (width + 1) * 760; at++) {
		if (at % (width + 1) === 0) continue
		grain = (grain * 48271) % 2147483647
		rows[at] = grain % 256
	}
	const palette = Buffer.from(
		Array.from({length: 256}, (_, shade) =>
			[0, 1, 2].map(part => (((index * (part + 3) * 41) % 160) + 40 + shade) % 256)
		).flat()
	)
	const header = Buffer.alloc(13)
	header.writeUInt32BE(width, 0)
	header.writeUInt32BE(900, 4)
	header.set([8, 3, 0, 0, 0], 8)
	const parts = [
		['IHDR', header],
		['PLTE', palette],
		['IDAT', deflateSync(rows)],
		['IEND', Buffer.alloc(0)]
	].map(([type, data]) => {
		const body = Buffer.concat([Buffer.from(type), data])
		const part = Buffer.alloc(body.length + 8)
		part.writeUInt32BE(data.length, 0)
		part.set(body, 4)
		part.writeUInt32BE(crc32(body), body.length + 4)
		return part
	})
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...parts])
}

// As many saves as Stash really holds, one in twenty-four without a picture and one stuck.
function seedStash(db, now, directory) {
	const tag = db.prepare('INSERT OR IGNORE INTO tags (name, definition, createdAt) VALUES (?, NULL, ?)')
	for (const name of TOPICS) tag.run(name, now - 40 * DAY)
	const note = db.prepare(
		`INSERT INTO notes (id, createdAt, source, status, issue, title, summary, text, url, identity, readAt, document)
		VALUES (?, ?, 'Website', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
	)
	const tagged = db.prepare('INSERT INTO note_tags (noteId, tag, position) VALUES (?, ?, ?)')
	const shown = db.prepare("INSERT INTO note_pictures (noteId, position, type) VALUES (?, 0, 'image/png')")
	for (let index = 0; index < 242; index++) {
		const id = uuid(index + 1)
		const topic = TOPICS[index % TOPICS.length]
		const title = `Scratch save ${String(index + 1).padStart(3, '0')}: ${topic} notes worth keeping`
		const summary = `A synthetic ${topic} article saved for measurement. It has a summary long enough to wrap onto a second line in the detail pane.`
		const text = `${summary}\n\n${'Paragraph of scratch body text. '.repeat(30)}`
		const stuck = index === 5
		note.run(
			id,
			now - index * 5 * HOUR,
			stuck ? 'failed' : 'ready',
			stuck ? 'The site answered with a bot check.' : null,
			title,
			summary,
			text,
			`https://example.com/${topic}/${index + 1}`,
			`scratch:${index + 1}`,
			now - index * 5 * HOUR,
			`# ${title}\n\n${text}`
		)
		tagged.run(id, topic, 0)
		tagged.run(id, TOPICS[(index + 2) % TOPICS.length], 1)
		if (index % 24 === 7) continue
		shown.run(id)
		mkdirSync(join(directory, 'pictures', id), {recursive: true})
		writeFileSync(join(directory, 'pictures', id, '0'), picture(index))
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
		`INSERT INTO rides (id, airline, airlineCode, number, "from", "to", departs, arrives, boardingAt, live, reservation, mode)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'flight')`
	)
	const reservation = JSON.stringify({boardingPass: false, confirmation: 'SCR4TC', seat: '12A', status: 'confirmed'})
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
				reservation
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
		'INSERT INTO chapters (series, number, title, pages, revisedAt, source, postedAt) VALUES (?, ?, ?, ?, NULL, ?, ?)'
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
	const read = db.prepare('INSERT INTO reading (series, number, done, page, readAt) VALUES (?, ?, 1, 11, 1)')
	for (let number = 1; number <= 20; number++) read.run('manga', number)
}

// A month of made-up AI calls, and the browsers signed in.
function seedGateway(db, now) {
	const call = db.prepare(
		`INSERT INTO ai_calls (id, owner, at, app, model, provider, spendSource, costUsd, costKnown, estimated, tokens, tokensKnown)
			VALUES (?, 'github:0', ?, ?, ?, ?, ?, ?, 1, 0, 9000, 1)`
	)
	const uses = [
		['stash', 'claude-opus-5-6', 'anthropic', 'byok', 0.11],
		['stash', 'gpt-6.3-astra', 'openai', 'openai', 0.04],
		['trips', 'gpt-6.3-astra', 'openai', 'openai', 0.05],
		['opm', 'gemini-4-neon', 'opencode', 'balance', 0.03]
	]
	// Ten rounds a day, as many calls as a busy month really holds, for the 29 days that always fall within the last 30 dates.
	for (let round = 0; round < 290; round++) {
		uses.forEach(([app, model, provider, payer, cost], index) => {
			const at = now - Math.round(round * 2.4 * HOUR) - index * 60_000
			call.run(`scratch-call-${round}-${index}`, at, app, model, provider, payer, cost * (1 + ((round * 7) % 10) / 10))
		})
	}
	const session = db.prepare(
		'INSERT INTO cookie_sessions (id, userId, address, browser, createdAt, lastSeenAt, lastActivityAt) VALUES (?, ?, ?, ?, ?, ?, ?)'
	)
	const browsers = [
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
		'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
		'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0'
	]
	browsers.forEach((browser, index) => {
		const seen = now - index * HOUR
		session.run(
			`scratch-session-${index}`,
			'github:0',
			`192.0.2.${10 + index}`,
			browser,
			now - (index + 1) * DAY,
			seen,
			seen
		)
	})
}

// Deploy reads the machine through these commands; each run answers them with the same invented machine, so both builds draw the same wall on any host and no real unit, process or workload name reaches a capture. One app has been down for two hours.
const SCRATCH_APPS = ['deploy', 'gateway', 'opm', 'portfolio', 'purcit-in-ostarie', 'scope', 'stash', 'trips']
const SCRATCH_HELPERS = [
	'cache-redis',
	'backups',
	'files',
	'mail',
	'metrics-postgres',
	'music',
	'photos',
	'queue',
	'runner',
	'search',
	'tunnel',
	'weather'
]

function scratchId(index) {
	return (index + 1).toString(16).padStart(12, 'c')
}

function deployTools(now) {
	const seconds = Math.floor(now / 1000)
	const systemctl = `
const args = process.argv.slice(2)
const user = args.includes('--user')
const apps = ${JSON.stringify(SCRATCH_APPS)}
const units = user
	? [
			...apps.map(name => ({unit: 'deslop-' + name + '.service', active: name === 'trips' ? 'failed' : 'active', sub: name === 'trips' ? 'failed' : 'running', description: 'Scratch ' + name})),
			{unit: 'deslop-deploy-caddy.service', active: 'active', sub: 'running', description: 'Scratch proxy'}
		]
	: ['cron', 'ssh', 'systemd-journald'].map(name => ({unit: name + '.service', active: 'active', sub: 'running', description: name}))
const names = args.slice(args.indexOf('--') + 1)
const show = fields => names.map(id => fields(id).join('\\n')).join('\\n\\n') + '\\n'
if (args.includes('list-units')) process.stdout.write(JSON.stringify(units))
else if (args.includes('list-timers')) process.stdout.write('[]')
else if (args.some(arg => arg.includes('LoadState')))
	process.stdout.write(show(id => ['Id=' + id, 'LoadState=loaded', 'Slice=deslop.slice', 'TriggeredBy=', 'Type=simple']))
else if (args.some(arg => arg.includes('ExecMainStatus')))
	process.stdout.write(show(id => ['Id=' + id, 'ActiveState=failed', 'SubState=failed', 'Result=exit-code', 'ExecMainCode=1', 'ExecMainStatus=1', 'StateChangeTimestamp=@${seconds - 2.2 * 3600}']))
else if (args.some(arg => arg.includes('FragmentPath')))
	process.stdout.write(show(id => ['Id=' + id, 'FragmentPath=/scratch/' + id, 'ActiveEnterTimestamp=@${seconds - 3 * 86_400}']))
`
	const docker = `
const names = ${JSON.stringify(SCRATCH_HELPERS)}
const ids = ${JSON.stringify(SCRATCH_HELPERS.map((_, index) => scratchId(index)))}
if (process.argv.includes('inspect'))
	process.stdout.write(ids.map(id => id + ' ${new Date(now - 6 * DAY).toISOString()} 0001-01-01T00:00:00Z').join('\\n'))
else
	process.stdout.write(names.map((name, index) => JSON.stringify({ID: ids[index], Labels: '', Names: name, Ports: '', State: 'running', Status: 'Up 6 days'})).join('\\n'))
`
	return {
		docker,
		journalctl: `if (process.argv.includes('--user-unit=deslop-trips.service')) process.stdout.write('Error: unable to open database file')`,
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

// The last day of the scratch machine's use, a reading a quarter of an hour, with a few busy hours as on a real one.
function seedDeploy(db, now) {
	const machine = db.prepare(
		`INSERT INTO samples (step, since, time, cpu, memoryTotal, memoryUsed, storageUsed, appsCoverage, cpuCoverage, memoryCoverage, storageCoverage)
		VALUES (?, ?, ?, ?, 64e9, ?, ?, ?, ?, ?, ?)`
	)
	const app = db.prepare(
		'INSERT INTO app_samples (step, since, app, cpu, memory, cpuCoverage) VALUES (?, ?, ?, ?, ?, ?)'
	)
	const ids = [
		...SCRATCH_APPS.map(name => `service:user:deslop-${name}.service`),
		'service:user:deslop-deploy-caddy.service',
		...SCRATCH_HELPERS.map((_, index) => `container:${scratchId(index)}`)
	]
	// Each series a range reads: how far apart its points stand and how many there are. A quarter is one of its own points.
	const points = [
		[60_000, 60],
		[900_000, 96],
		[HOUR, 168],
		[6 * HOUR, 120]
	].flatMap(([step, count]) => Array.from({length: count}, (_, index) => ({quarter: count - index, step})))
	db.exec('BEGIN')
	for (const {quarter, step} of points) {
		const since = (Math.floor(now / step) - quarter) * step
		const hour = Math.floor(quarter / 4)
		const busy = 18 + ((hour * 7) % 11) * 2
		machine.run(step, since, since + step - 1000, busy, 38e9 + ((hour * 5) % 9) * 1e9, 300e9, step, step, step, step)
		ids.forEach((id, index) => {
			if (id.includes('trips') && since > now - 2.5 * HOUR) return
			const spike = (hour * 5 + index * 7) % 23
			app.run(
				step,
				since,
				id,
				(0.4 + index / 40) * (spike === 0 ? 2.6 : spike < 4 ? 1.6 : 1),
				(1 + index / 8 + (quarter % 9) / 10) * 2e8,
				step
			)
		})
	}
	db.exec('COMMIT')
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

// The red button of the question a delete asks.
const CONFIRM = 'dialog[open] [data-variant="danger"]'

// Steps with `result` add the time from their input to what they wait for to the run's time to result; `folded: true` runs a step only below 700 px, where the shell shows one column.
export const journeys = {
	deploy: {
		name: 'Open the app that is down, then a helper',
		servers: [{app: 'deploy', seed: seedDeploy, tools: deployTools}],
		steps: [
			{label: 'list', wait: 'a[href="/?tile=trips"] [data-tone="error"]'},
			{
				click: 'a[href="/?tile=trips"]',
				label: 'open Trips',
				result: true,
				until: '[data-open] [data-opened="/?tile=trips"]'
			},
			{click: '[data-back]', folded: true, gone: '[data-open]', label: 'back'},
			{
				click: 'a[href="/?tile=helpers"]',
				label: 'open the helpers',
				result: true,
				until: '[data-opened="/?tile=helpers"]'
			},
			{click: '[data-opened] a[data-row-link]', label: 'open one', result: true, until: '[data-opened] dl'}
		]
	},
	gateway: {
		name: 'Open what an app spent',
		servers: [{app: 'gateway', seed: seedGateway}],
		steps: [
			{label: 'list', wait: 'a[href="/?tile=stash"]'},
			{
				click: 'a[href="/?tile=stash"]',
				label: 'open stash',
				result: true,
				until: '[data-open] [data-opened="/?tile=stash"]'
			}
		]
	},
	opm: {
		name: 'Open the next unread chapter',
		servers: [{app: 'opm', seed: seedOpm}],
		steps: [
			{label: 'library', wait: 'a[aria-label^="Chapter 21,"]'},
			{click: 'a[aria-label^="Chapter 21,"]', label: 'open', result: true, until: '.ui-reader img[src^="data:"]'}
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
		name: 'Open one failing app, then another',
		servers: [{app: 'scope', ingest: ingestScope}],
		steps: [
			{label: 'list', wait: 'a[href="/?tile=deploy"]'},
			{
				click: 'a[href="/?tile=deploy"]',
				label: 'open Deploy',
				result: true,
				until: '[data-open] [data-opened="/?tile=deploy"]'
			},
			{click: '[data-back]', folded: true, label: 'back', until: 'a[href="/?tile=opm"]'},
			{click: 'a[href="/?tile=opm"]', label: 'open OPM', result: true, until: '[data-opened="/?tile=opm"]'}
		]
	},
	stash: {
		name: 'Open a save and delete it',
		servers: [{app: 'stash', seed: seedStash}],
		steps: [
			{label: 'wall', wait: 'Scratch save 001: design notes worth keeping'},
			{click: 'Scratch save 002: typography notes worth keeping', idle: 600, label: 'open'},
			{click: 'Delete', label: 'ask', until: CONFIRM},
			{click: CONFIRM, gone: 'Scratch save 002: typography notes worth keeping', label: 'delete', result: true}
		]
	},
	trips: {
		name: 'Open a trip and delete its ride',
		servers: [{app: 'trips', seed: seedTrips}],
		steps: [
			{label: 'trips', wait: 'a[aria-label*="SA 506"]'},
			{click: 'a[aria-label*="SA 506"]', label: 'open ride', until: 'article[aria-label*="SA 506"]'},
			{click: 'article[aria-label*="SA 506"] [popovertarget]', label: 'menu'},
			{click: '~Delete SA 506', label: 'ask', until: CONFIRM},
			{click: CONFIRM, gone: 'article[aria-label*="SA 506"]', label: 'delete', result: true}
		]
	}
}
