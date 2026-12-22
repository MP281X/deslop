import {assert, it} from '@effect/vitest'

import {Array, Option, Struct} from 'effect'

import {NoteId} from './contract.ts'
import {pageBlocks} from './screen.ts'

const ID = NoteId.make('00000000-0000-4000-8000-000000000001')
const COVER = `/api/notes/${ID}/pictures/0`

it('sets a note as parts in reading order, its own picture left to lead the page', () => {
	const blocks = pageBlocks(
		'What it is about.',
		`## Setup\n\nOne ![A chart](picture:1 "300x400") two.\n\n1. First\n2. Second\n\n![Cover](picture:0)\n\n---\n\n> Said`,
		{id: ID, picture: Option.some(COVER)}
	)
	assert.deepStrictEqual(Array.map(blocks, Struct.get('kind')), [
		'paragraph',
		'heading',
		'paragraph',
		'pictures',
		'paragraph',
		'item',
		'item',
		'quote'
	])
	assert.deepStrictEqual(Array.getSomes(Array.map(blocks, Struct.get('mark'))), ['1.', '2.'])
	assert.deepStrictEqual(Array.flatten(Array.getSomes(Array.map(blocks, Struct.get('pictures')))), [
		{
			alt: 'A chart',
			height: Option.some(400),
			instead: Option.none(),
			key: `/api/notes/${ID}/pictures/1`,
			width: Option.some(300)
		}
	])
})

it('gives the text the same places before and after the gist, so nothing under a reader moves', () => {
	const owner = {id: ID, picture: Option.none()}
	const bare = pageBlocks('', 'One.\n\nTwo.', owner)
	const led = pageBlocks('Gist.', 'One.\n\nTwo.', owner)
	assert.deepStrictEqual(Array.map(bare, Struct.get('id')), [1, 2])
	assert.deepStrictEqual(Array.map(led, Struct.get('id')), [0, 1, 2])
})
