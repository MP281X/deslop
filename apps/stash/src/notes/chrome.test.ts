import {assert, it} from '@effect/vitest'

import {Array} from 'effect'

import {withoutLinkedPageChrome, withoutPageChrome} from './chrome.ts'

const WORDS = [
	'# Actors',
	'Isolated, durable processes that run in your backend: the primitive for agents and realtime.',
	'- [State](https://rivet.dev/docs/state/)',
	'```\n[Docs](https://rivet.dev/docs/)\n© 2026\n```',
	'![Diagram](picture:3)',
	'Run `npm install rivetkit` to start.'
]

it('drops the menus over a page’s words, a menu’s heading with its lines, and the foot under them', () => {
	const page = Array.join(
		[
			'[Skip to main content](https://rivet.dev/docs/#main)',
			'![Cover](picture:0)',
			'[Startups](https://rivet.dev/startups/)[Enterprise](https://rivet.dev/enterprise/)',
			'Solutions',
			'Search...⌘K[GitHub](https://github.com/rivet-dev)',
			'*   ',
			'    *   [Overview](https://rivet.dev/docs/)',
			...Array.take(WORDS, 3),
			'## Breadcrumbs',
			'1.   [Docs](https://rivet.dev/docs/)',
			...Array.drop(WORDS, 3),
			'### Legal',
			'*   [Terms](https://rivet.dev/terms/)',
			'*   [Privacy Policy](https://rivet.dev/privacy/)',
			'[Discord](https://discord.gg/rivet)',
			'© 2026 Rivet Gaming, Inc. All rights reserved.',
			'Postgres is a trademark of the PostgreSQL Community Association.'
		],
		'\n\n'
	)
	assert.strictEqual(withoutPageChrome(page), Array.join(['![Cover](picture:0)', ...WORDS], '\n\n'))
})

it('keeps a page whose links are its words, references, tables, a menu of dishes, captions, code and a product’s name', () => {
	const references = Array.join(
		[
			'The DataVendor™ hub matches data with AI companies that need training supply.',
			'## References',
			'- [Rivet docs](https://rivet.dev/docs/)',
			'- [Miniflare](https://miniflare.dev/)'
		],
		'\n\n'
	)
	assert.strictEqual(withoutPageChrome(references), references)
	const gallery = '[![Logo](picture:0)](https://a.dev/)\n\n[Docs](https://a.dev/docs)\n\n[Blog](https://a.dev/blog)'
	assert.strictEqual(withoutPageChrome(gallery), gallery)
	const cited = `${references}\n\n- [Workers](https://workers.dev/)\n\n© 2026 DataVendor`
	assert.strictEqual(withoutPageChrome(cited), cited)
	const table = `${WORDS[0] ?? ''}\n\n| [A](https://a.dev/) | [B](https://b.dev/) |\n| --- | --- |\n| [C](https://c.dev/) | [D](https://d.dev/) |`
	assert.strictEqual(withoutPageChrome(table), table)
	const menu = `${WORDS[1]}\n\n## Menu\n\nPizza margherita\n\nTiramisu`
	assert.strictEqual(withoutPageChrome(menu), menu)
	const pictured = Array.join(['![Harbour](picture:0)', 'The harbour at dawn', WORDS[1] ?? ''], '\n\n')
	assert.strictEqual(withoutPageChrome(`[Skip to content](https://a.dev/#main)\n\n${pictured}`), pictured)
	const code = `${WORDS[1]}\n\n\`\`\`\nfirst\n\n\n\nlast\n\`\`\``
	assert.strictEqual(withoutPageChrome(`[Skip to content](https://a.dev/#main)\n\n${code}`), code)
})

it('cleans only the sections a web page made, and leaves a post’s own as written', () => {
	const menu = '[Skip to content](https://a.dev/#main)\n\n[Docs](https://a.dev/docs)'
	const post = `# Lena on X\n\nLena · https://x.com/lena/status/1\n\n${menu}\n\n**Lena (@lena)**: Look at this page.`
	const page = `## A page\n\na.dev · https://a.dev/\n\n${menu}\n\nThe page’s words, long enough to read as a sentence.`
	assert.strictEqual(
		withoutLinkedPageChrome(`${post}\n\n${page}`),
		`${post}\n\n## A page\n\na.dev · https://a.dev/\n\nThe page’s words, long enough to read as a sentence.`
	)
})
