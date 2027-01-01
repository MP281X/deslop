import {assert, it} from '@effect/vitest'

import {Option, String} from 'effect'

import {pageText} from './article.ts'

it('reads a page as Markdown with its links, without its menus and scripts, and never takes its icon for a picture', () => {
	const extraction = pageText(
		`<html><head>
<title>Fallback title</title>
<meta property="og:title" content="Soup &amp; bread">
<meta property="og:site_name" content="Kitchen">
<meta name="description" content="Two recipes.">
<link rel="icon" type="image/png" sizes="192x192" href="/icon.png">
</head><body>
<nav>Menu</nav>
<main><h1>Soup</h1><p>Simmer the <a href="/lentils">lentils</a>.</p><ul><li>Salt</li></ul></main>
<script>track()</script>
</body></html>`,
		new URL('https://example.com/soup')
	)
	assert.strictEqual(extraction.title, 'Soup & bread')
	assert.deepStrictEqual(extraction.author, Option.some('Kitchen'))
	assert.deepStrictEqual(extraction.image, Option.none())
	assert.strictEqual(
		extraction.text,
		'Two recipes.\n\n# Soup\n\nSimmer the [lentils](https://example.com/lentils).\n\n- Salt'
	)
})

it('names an address whole, its parentheses too, and a late picture by its own', () => {
	const extraction = pageText(
		'<main><a href="/wiki/Rust_(language)">Rust</a><img src="/blank.gif" data-src="/diagram_(1).png"></main>',
		new URL('https://example.com/soup')
	)
	assert.strictEqual(
		extraction.text,
		'[Rust](https://example.com/wiki/Rust_(language))\n\n![](https://example.com/diagram_(1).png)'
	)
})

it('reads a page nested thousands deep as empty, so the reader takes it', () => {
	const deep = `${String.repeat('<div>', 20_000)}Soup`
	assert.strictEqual(pageText(deep, new URL('https://example.com/soup')).text, '')
})

it('counts link text across nested markup without hiding the article beside the menu', () => {
	const links = String.repeat('<a href="/item"> A <b>link</b> </a>', 4)
	const extraction = pageText(
		`<main><div><section>${links}</section></div><p>Keep this sentence with the links that explain it. ${links}</p></main>`,
		new URL('https://example.com/')
	)
	assert.include(extraction.text, 'Keep this sentence')
	assert.lengthOf(String.split(extraction.text, 'https://example.com/item'), 5)
})
