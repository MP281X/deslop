import {assert, it} from '@effect/vitest'

import {Array, Effect, FileSystem, Function, Option, Path, Predicate, Record, String, pipe} from 'effect'

import {ChildProcessSpawner} from 'effect/process'

import {agentTextFindings, checkAgentText} from '#agent-text.ts'

const TARGETS = {
	'agents/my file.md': '# My file',
	'agents/proof.md': `---
name: proof
---
# Proof

## Before/After routing

\`\`\`bash
# bash comment
\`\`\`

## Setup

## Setup

### AWS CLI

## The \`<ui-skill>\` path

## A &amp; B

> ## Quoted

## _private

<a id="custom-id"></a>`,
	'agents/skills/ui/SKILL.md': '# UI',
	'apps/stash/README.md': '# Stash\n\n## Scratch proof',
	'packages/components/src/web': '',
	'src/app.ts': 'export const ok = true'
}

// Each text of an AGENTS.md at the root, with what is wrong in it.
const TEXTS = [
	{
		found: [
			'AGENTS.md:1: broken relative link "packages/missing.md"',
			'AGENTS.md:2: broken relative link "../outside.md"',
			'AGENTS.md:3: broken relative link "missing file.md"',
			'AGENTS.md:6: broken relative link "agents/gone.md"'
		],
		name: 'refuses a link to a missing file, out of the repository or by reference',
		text: `See [missing](packages/missing.md).
See [escape](../outside.md) and [encoded](agents/my%20file.md "Title").
See [angle](<missing file.md>), [web](packages/components/src/web) and [query](agents/skills/ui/SKILL.md?plain=1).
See [ref][r], [\`proof\`](agents/proof.md) and [![shot](src/app.ts)](agents/proof.md).

[r]: agents/gone.md
[s]: agents/skills/ui/SKILL.md`
	},
	{
		found: [
			'AGENTS.md:3: broken heading anchor "#no-such-heading"',
			'AGENTS.md:3: broken heading anchor "#"',
			'AGENTS.md:3: broken heading anchor "agents/proof.md#bash-comment"',
			'AGENTS.md:3: broken heading anchor "apps/stash/README.md#missing"'
		],
		name: 'follows a heading anchor through code spans, entities, quotes, repeats and line numbers',
		text: `Valid [before/after](agents/proof.md#beforeafter-routing), [dup](agents/proof.md#setup-1), [html](agents/proof.md#custom-id), [upper](agents/proof.md#AWS-CLI), [line](src/app.ts#L10-L20).
Valid [code](agents/proof.md#the-ui-skill-path), [entity](agents/proof.md#a--b), [quoted](agents/proof.md#quoted), [private](agents/proof.md#_private), [readme](apps/stash/README.md#scratch-proof).
Broken [self](#no-such-heading), [empty](#), [other](agents/proof.md#bash-comment), [readme](apps/stash/README.md#missing).`
	},
	{
		found: ['AGENTS.md:3: broken relative link "missing1.md"'],
		name: 'pairs inline code within its paragraph and reads a long one',
		text: `A stray \` backtick.

See [real](missing1.md).

Ignored \`[code](missing2.md)\` span.

${String.repeat('word ', 2000)}end](unmatched.md)`
	},
	{
		found: [],
		name: 'leaves other schemes, absolute paths, code, placeholders and escaped brackets alone',
		text: `External [pr](https://github.com/MP281X/deslop/pull/1034), [http](http://example.com), [mail](mailto:dev@example.com), [file](file:///tmp/a.md), [proto](//example.com/a).
Absolute [clip](/abs/clip.mp4) and inline code \`![](/abs/clip.mp4)\` and \`\` \`[bad](missing.md)\` \`\`.
Placeholders [skill](<ui-skill>), [css](<ui-skill>/references/craft.md), [app](apps/<app>/AGENTS.md).
Escaped \\[not](missing.md) and indexing arr[0](missing.md).

\`\`\`sh
cat <ui-skill>/references/craft.md
[fenced](missing.md)
\`\`\`

~~~md
[tilde-fenced](also-missing.md)
~~~`
	}
]

function provideFiles(files: Record.ReadonlyRecord<string, string>) {
	return Effect.provideService(
		FileSystem.FileSystem,
		FileSystem.makeNoop({
			exists: target => Effect.succeed(Record.has(files, target)),
			readFileString: target =>
				pipe(
					files,
					Record.get(target),
					Option.match({onNone: () => Effect.die(`Unexpected file read: ${target}`), onSome: Effect.succeed})
				)
		})
	)
}

const heads = Array.map((finding: string) => pipe(finding, String.split(' — '), Array.headNonEmpty))

it.layer(Path.layer)(test => {
	test.effect.each(TEXTS)(
		'$name',
		Effect.fnUntraced(function* (example) {
			const findings = yield* provideFiles({...TARGETS, 'AGENTS.md': example.text})(agentTextFindings(['AGENTS.md']))
			assert.deepStrictEqual(heads(findings), example.found)
		})
	)

	test.effect(
		'reads every agent file, resolves a link from its own file and keeps a sentence in one shared place',
		Effect.fnUntraced(function* () {
			const files = {
				'AGENTS.md': 'Keep shared rules in one place across the whole repository.',
				'agents/preferences.md': 'See [ui](skills/ui/SKILL.md#missing).',
				'agents/skills/ui/SKILL.md': 'Keep shared rules in one place across the whole repository.',
				'apps/opm/AGENTS.md': 'Local settings go in this app’s untracked `.env` file.',
				'apps/stash/AGENTS.md': 'Local settings go in this app’s untracked `.env` file.\nSee [missing](NOPE.md).'
			}
			const report = yield* pipe(
				checkAgentText,
				provideFiles(files),
				Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, {
					...ChildProcessSpawner.make(Function.constant(Effect.die('Only the list of files is read'))),
					string: () => Effect.succeed(Array.join(Record.keys(files), '\0'))
				}),
				Effect.flip,
				Effect.map(failure => (Predicate.isString(failure) ? String.split(failure, '\n') : []))
			)
			assert.deepStrictEqual(heads(report), [
				'AGENTS.md:1, agents/skills/ui/SKILL.md:1: duplicate sentence "keep shared rules in one place across the whole repository"',
				'agents/preferences.md:1: broken heading anchor "skills/ui/SKILL.md#missing"',
				'apps/stash/AGENTS.md:2: broken relative link "NOPE.md"'
			])
		})
	)
})
