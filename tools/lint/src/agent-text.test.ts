import {assert, it} from '@effect/vitest'

import {Array, Effect, FileSystem, Function, Option, Path, Predicate, Record, String, pipe} from 'effect'

import {ChildProcessSpawner} from 'effect/process'

import {agentTextFindings, checkAgentText} from '#agent-text.ts'

const TARGETS = {
	'agents/proof.md': `# Proof

## Before/After routing

\`\`\`bash
# bash comment
\`\`\`

### The \`vp check\` step

## See [ui](skills/ui/SKILL.md)`,
	'agents/skills/ui/SKILL.md': '# UI',
	'packages/components/src/web': '',
	'src/app.ts': 'export const ok = true'
}

// Each text of an AGENTS.md at the root, with what is wrong in it.
const TEXTS = [
	{
		found: [
			'AGENTS.md:1: broken relative link "packages/missing.md"',
			'AGENTS.md:1: broken relative link "../outside.md"',
			'AGENTS.md:3: broken heading anchor "#no-such-heading"',
			'AGENTS.md:3: broken heading anchor "agents/proof.md#bash-comment"',
			'AGENTS.md:3: broken heading anchor "agents/proof.md#see-uiskillsuiskillmd"'
		],
		name: 'refuses a link to a missing file, out of the repository or to no heading',
		text: `See [missing](packages/missing.md) and [escape](../outside.md).
See [web](packages/components/src/web), [line](src/app.ts#L10), [route](agents/proof.md#beforeafter-routing) and [step](agents/proof.md#the-vp-check-step).
See [self](#no-such-heading), [comment](agents/proof.md#bash-comment) and [linked](agents/proof.md#see-uiskillsuiskillmd).`
	},
	{
		found: [
			...Array.map([6, 7, 8, 9], line => `AGENTS.md:${line}: unreadable code`),
			'AGENTS.md: a code fence or the frontmatter stays open.',
			...Array.map([1, 2, 3, 4, 5], line => `AGENTS.md:${line}: unreadable link`),
			'AGENTS.md:8: broken relative link "missing.md"'
		],
		name: 'refuses what it can’t read, where a broken link could hide',
		text: `See [angle](<missing.md>).
See [title](missing.md "Title").
See [empty](agents/proof.md#).
See [split](
[reference]: missing.md
A code span \`over two
lines\` of text.
An escaped \\\` hides [link](missing.md) up to the next \\\`.
A \`\`double \` one\`\` [link](agents/proof.md) \` too.
\`\`\`\`md
\`\`\``
	},
	{
		found: ['AGENTS.md:15: broken relative link "missing.md"'],
		name: 'leaves other schemes, absolute paths and code alone, and reads on after frontmatter and a fence',
		text: `---
description: |
  \`\`\`
---
External [pr](https://github.com/MP281X/deslop/pull/1034), [mail](mailto:dev@example.com) and [proto](//example.com/a).
Absolute [clip](/abs/clip.mp4) and inline code \`![](/abs/clip.mp4)\` beside \`[bad](missing.md)\`.

  \`\`\`\`md
[fenced](missing.md)
\`\`\`
\`\`\`\`
~~~
[fenced](missing.md)
~~~
See [real](missing.md).`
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
