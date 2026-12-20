import {assert, it} from '@effect/vitest'

import {
	Array,
	Data,
	Effect,
	FileSystem,
	Function,
	Option,
	Path,
	Predicate,
	Record,
	Sink,
	Stream,
	String,
	pipe
} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {agentTextFindings, checkAgentText} from '#agent-text.ts'

const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

function memoryFs(files: Record<string, string>, directories: readonly string[] = []) {
	return FileSystem.makeNoop({
		exists: target => Effect.succeed(Record.has(files, target) || Array.contains(directories, target)),
		readFileString: target =>
			pipe(
				files,
				Record.get(target),
				Option.match({onNone: () => Effect.die(`Unexpected file read: ${target}`), onSome: Effect.succeed})
			)
	})
}

it.layer(Path.layer)(test => {
	test.effect(
		'discovers all agent Markdown paths via git glob pathspecs and reports broken links and duplicates',
		Effect.fnUntraced(function* () {
			const expectedArgs = [
				'ls-files',
				'-z',
				'--cached',
				'--others',
				'--exclude-standard',
				'--',
				':(glob)agents/**/*.md',
				'AGENTS.md',
				':(glob)**/AGENTS.md'
			]
			const files = {
				'AGENTS.md': '# Deslop\n\nKeep shared rules in one place across the whole repository.\n',
				'agents/preferences.md': '# Preferences\n\nSee [ui](skills/ui/SKILL.md#missing).\n',
				'agents/skills/ui/SKILL.md': '# UI\n\nKeep shared rules in one place across the whole repository.\n',
				'apps/stash/AGENTS.md': '# Stash\n\nSee [missing](NOPE.md).\n'
			}
			const spawner = ChildProcessSpawner.make(
				Effect.fnUntraced(function* (command) {
					if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die('Unexpected pipeline')
					assert.strictEqual(command.command, 'git')
					assert.deepStrictEqual(command.args, expectedArgs)
					return ChildProcessSpawner.makeHandle({
						all: Stream.empty,
						exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
						exitStatus: Effect.succeed(Status.Exited({code: ChildProcessSpawner.ExitCode(0)})),
						getInputFd: Function.constant(Sink.drain),
						getOutputFd: Function.constant(Stream.empty),
						isRunning: Effect.succeed(false),
						kill: () => Effect.void,
						pid: ChildProcessSpawner.ProcessId(42),
						stderr: Stream.empty,
						stdin: Sink.drain,
						stdout: Stream.encodeText(Stream.make(Array.join(Record.keys(files), '\0'))),
						unref: Effect.succeed(Effect.void)
					})
				})
			)
			const error = yield* pipe(
				checkAgentText,
				Effect.provideService(FileSystem.FileSystem, memoryFs(files)),
				Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
				Effect.flip
			)
			assert.isTrue(Predicate.isString(error))
			if (!Predicate.isString(error)) return
			assert.isTrue(String.includes(error, 'duplicate sentence'))
			assert.isTrue(
				String.includes(error, 'agents/preferences.md:3: broken heading anchor "skills/ui/SKILL.md#missing"')
			)
			assert.isTrue(String.includes(error, 'apps/stash/AGENTS.md:3: broken relative link "NOPE.md"'))
		})
	)

	test.effect(
		'flags broken relative file paths, escaping links and reference definitions, and accepts valid replacements',
		Effect.fnUntraced(function* () {
			const broken = {
				'AGENTS.md': Array.join(
					[
						'# Deslop',
						'',
						'See [missing](packages/missing.md).',
						'See [escape](../outside.md).',
						'See [ref][r].',
						'',
						'[r]: agents/gone.md'
					],
					'\n'
				),
				'agents/skills/ui/references/proof.md': 'See [bad](../../worker/MISSING.md) and [angle](<missing file.md>).\n'
			}
			const rejected = yield* Effect.provideService(
				agentTextFindings(Record.keys(broken)),
				FileSystem.FileSystem,
				memoryFs(broken)
			)
			assert.strictEqual(rejected.length, 5)
			assert.isTrue(Array.some(rejected, finding => String.includes(finding, 'AGENTS.md:3: broken relative link')))
			assert.isTrue(Array.some(rejected, finding => String.includes(finding, 'AGENTS.md:4: broken relative link')))
			assert.isTrue(Array.some(rejected, finding => String.includes(finding, 'AGENTS.md:7: broken relative link')))
			assert.isTrue(
				Array.some(rejected, finding =>
					String.includes(
						finding,
						'agents/skills/ui/references/proof.md:1: broken relative link "../../worker/MISSING.md"'
					)
				)
			)
			assert.isTrue(
				Array.some(rejected, finding =>
					String.includes(finding, 'agents/skills/ui/references/proof.md:1: broken relative link "missing file.md"')
				)
			)

			const fixed = {
				'AGENTS.md': Array.join(
					[
						'# Deslop',
						'',
						'See [web](packages/components/src/web) and [ref][r].',
						'See [query](agents/skills/ui/SKILL.md?plain=1) and [encoded](agents/my%20file.md "Title").',
						'',
						'[r]: agents/skills/ui/SKILL.md'
					],
					'\n'
				),
				'agents/my file.md': '# My file\n',
				'agents/skills/ui/SKILL.md':
					'# UI\n\n[![shot](references/shot.png)](references/proof.md) and [`craft.md`](references/craft.md).\n',
				'agents/skills/ui/references/craft.md': '# Craft\n',
				'agents/skills/ui/references/proof.md': 'See [worker](../../worker/SKILL.md) and [angle](<craft.md>).\n',
				'agents/skills/ui/references/shot.png': '',
				'agents/skills/worker/SKILL.md': '# Worker\n'
			}
			const accepted = yield* Effect.provideService(
				agentTextFindings(['AGENTS.md', 'agents/skills/ui/SKILL.md', 'agents/skills/ui/references/proof.md']),
				FileSystem.FileSystem,
				memoryFs(fixed, ['packages/components/src/web'])
			)
			assert.deepStrictEqual(accepted, [])
		})
	)

	test.effect(
		'checks local and cross-file Markdown heading anchors including code spans, entities, quotes and line anchors',
		Effect.fnUntraced(function* () {
			const files = {
				'AGENTS.md': Array.join(
					[
						'# Deslop',
						'',
						'Valid [before/after](agents/proof.md#beforeafter-routing), [dup](agents/proof.md#setup-1), [html](agents/proof.md#custom-id), [upper](agents/proof.md#AWS-CLI), [line](src/app.ts#L10-L20).',
						'Valid [code](agents/proof.md#the-ui-skill-path), [entity](agents/proof.md#a--b), [quoted](agents/proof.md#quoted), [private](agents/proof.md#_private), [readme](apps/stash/README.md#scratch-proof).',
						'Broken [self](#no-such-heading), [empty](#), [other](agents/proof.md#bash-comment), [readme](apps/stash/README.md#missing).'
					],
					'\n'
				),
				'agents/proof.md': Array.join(
					[
						'---',
						'name: proof',
						'---',
						'# Proof',
						'',
						'## Before/After routing',
						'',
						'```bash',
						'# bash comment',
						'```',
						'',
						'## Setup',
						'',
						'## Setup',
						'',
						'### AWS CLI',
						'',
						'## The `<ui-skill>` path',
						'',
						'## A &amp; B',
						'',
						'> ## Quoted',
						'',
						'## _private',
						'',
						'<a id="custom-id"></a>'
					],
					'\n'
				),
				'apps/stash/README.md': '# Stash\n\n## Scratch proof\n',
				'src/app.ts': 'export const ok = true\n'
			}
			const findings = yield* Effect.provideService(
				agentTextFindings(['AGENTS.md', 'agents/proof.md']),
				FileSystem.FileSystem,
				memoryFs(files)
			)
			assert.strictEqual(findings.length, 4)
			assert.isTrue(
				Array.some(findings, finding =>
					String.includes(finding, 'AGENTS.md:5: broken heading anchor "#no-such-heading"')
				)
			)
			assert.isTrue(Array.some(findings, finding => String.includes(finding, 'AGENTS.md:5: broken heading anchor "#"')))
			assert.isTrue(
				Array.some(findings, finding =>
					String.includes(finding, 'AGENTS.md:5: broken heading anchor "agents/proof.md#bash-comment"')
				)
			)
			assert.isTrue(
				Array.some(findings, finding =>
					String.includes(finding, 'AGENTS.md:5: broken heading anchor "apps/stash/README.md#missing"')
				)
			)
		})
	)

	test.effect(
		'keeps inline-code pairing within paragraphs and handles long paragraphs without overflowing',
		Effect.fnUntraced(function* () {
			const files = {
				'AGENTS.md': Array.join(
					[
						'A stray ` backtick.',
						'',
						'See [real](missing1.md).',
						'',
						'Ignored `[code](missing2.md)` span.',
						'',
						`${String.repeat('word ', 2000)}end](unmatched.md)`
					],
					'\n'
				)
			}
			const findings = yield* Effect.provideService(
				agentTextFindings(Record.keys(files)),
				FileSystem.FileSystem,
				memoryFs(files)
			)
			assert.deepStrictEqual(findings, [
				'AGENTS.md:3: broken relative link "missing1.md" — "missing1.md" does not exist.'
			])
		})
	)

	test.effect(
		'ignores external schemes, absolute paths, code spans, fenced blocks, template placeholders and escaped brackets',
		Effect.fnUntraced(function* () {
			const files = {
				'agents/skills/prototype/SKILL.md': Array.join(
					[
						'# Prototype',
						'',
						'External [pr](https://github.com/MP281X/deslop/pull/1034), [http](http://example.com), [mail](mailto:dev@example.com), [file](file:///tmp/a.md), [proto](//example.com/a).',
						'Absolute [clip](/abs/clip.mp4) and inline code `![](/abs/clip.mp4)` and `` `[bad](missing.md)` ``.',
						'Placeholders [skill](<ui-skill>), [css](<ui-skill>/references/craft.md), [app](apps/<app>/AGENTS.md).',
						'Escaped \\[not](missing.md) and indexing arr[0](missing.md).',
						'',
						'```sh',
						'cat <ui-skill>/references/craft.md',
						'[fenced](missing.md)',
						'```',
						'',
						'~~~md',
						'[tilde-fenced](also-missing.md)',
						'~~~'
					],
					'\n'
				)
			}
			const findings = yield* Effect.provideService(
				agentTextFindings(Record.keys(files)),
				FileSystem.FileSystem,
				memoryFs(files)
			)
			assert.deepStrictEqual(findings, [])
		})
	)

	test.effect(
		'allows app-local AGENTS.md files to repeat one another while rejecting shared duplicates',
		Effect.fnUntraced(function* () {
			const files = {
				'apps/opm/AGENTS.md': 'Local settings go in this app’s untracked `.env` file.\n',
				'apps/stash/AGENTS.md': 'Local settings go in this app’s untracked `.env` file.\n',
				'tools/create/app/template/AGENTS.md': 'Local settings go in this app’s untracked `.env` file.\n'
			}
			const findings = yield* Effect.provideService(
				agentTextFindings(Record.keys(files)),
				FileSystem.FileSystem,
				memoryFs(files)
			)
			assert.deepStrictEqual(findings, [])
		})
	)
})
