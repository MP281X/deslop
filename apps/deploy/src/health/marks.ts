import {Record, String, pipe} from 'effect'

import {brandMarks} from '@deslop/components/marks'

import {browserMarks, executableMarks} from './marks-artwork.gen.ts'

// Linux reports the executable basename. The display name, tool shims and architecture suffixes can differ.
const programs: Readonly<Record<string, string>> = {
	...browserMarks,
	...executableMarks,
	'claude code': executableMarks.claude,
	cloudflared: executableMarks.cloudflare,
	'git-remote-https': executableMarks.git,
	mysqld: executableMarks.mysql,
	node: executableMarks.nodejs,
	'node.js': executableMarks.nodejs,
	nvim: executableMarks.neovim,
	postgres: executableMarks.postgresql,
	'redis-server': executableMarks.redis,
	rustc: executableMarks.rust,
	sqlite3: executableMarks.sqlite,
	't3 code': brandMarks.t3,
	't3-code': brandMarks.t3,
	t3code: brandMarks.t3,
	tsc: executableMarks.typescript,
	tsgo: executableMarks.typescript,
	tsserver: executableMarks.typescript,
	'typescript server': executableMarks.typescript,
	vp: executableMarks.vite
}

export function executableMark(name: string) {
	return Record.get(
		programs,
		pipe(
			name,
			String.toLowerCase,
			String.replace(/^.*\//u, ''),
			String.replace(/^codex-(?:x86_64|aarch64)-.*$/u, 'codex'),
			String.replace(/^(?<program>python|node|php|ruby)\d+(?:\.\d+)*$/u, '$<program>')
		)
	)
}
