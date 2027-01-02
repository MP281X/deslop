import {assert, it} from '@effect/vitest'

import {Array} from 'effect'

import {socketProof} from './server.ts'

const LOGIN = '/user.slice/user-1000.slice'
const AGENT = `${LOGIN}/user@1000.service/app.slice/app-t3.slice/t3code-claude-1.scope`

function held(cgroup: string, state = 'ESTAB') {
	return `${state} 0      0      192.0.2.1:40000 192.0.2.1:443 cgroup:${cgroup}\n`
}

it('takes a call for the admin’s own only from what somebody runs in this login', () => {
	for (const lines of [held(AGENT), held(AGENT) + held(AGENT), held(`${LOGIN}/session-4.scope`)]) {
		assert.strictEqual(socketProof(lines, 1000), 'login')
	}
	const others = [
		// Gone, or between two states.
		'',
		held(AGENT, 'FIN-WAIT-1'),
		// An app, whatever it starts, and any other service of this login, which may fetch what others tell it to.
		held(`${LOGIN}/user@1000.service/deslop.slice/deslop-stash.service`),
		held(`${LOGIN}/user@1000.service/deslop.slice/run-1.scope`),
		held(`${LOGIN}/user@1000.service/app.slice/minecraft.service`),
		// Another login, the system and its containers.
		held('/user.slice/user-1001.slice/session-4.scope'),
		held('/user.slice/user-10000.slice/session-4.scope'),
		held('/system.slice/docker-1.scope'),
		// What the kernel no longer names.
		held('unreachable:1f3'),
		'ESTAB 0 0 192.0.2.1:40000 192.0.2.1:443\n',
		// Two on one port, of which one is an app's.
		held(AGENT) + held(`${LOGIN}/user@1000.service/deslop.slice/deslop-stash.service`)
	]
	assert.deepStrictEqual(
		Array.map(others, lines => socketProof(lines, 1000)),
		['absent', 'not-established', ...Array.replicate('disallowed', 8), 'ambiguous']
	)
})
