import {defineConfig} from 'vite-plus'

import {lint} from './tools/lint/src/lint.ts'
import {repository} from './tools/lint/src/repository.ts'

// Building a land is long work: these run on Node itself, as the game's server does. Vite's own loader makes the same work
// five times as slow.
const NATIVE = 'apps/signal/src/{atlas,lobby,rules}/**/*.test.ts'

// Compact output mixes findings with every file's scores and threshold history.
function findings(options = '') {
	return `bash -o pipefail -c "fallow ${options} --format compact --fail-on-findings --quiet | sed -E '/^(health-score|vital-signs|cyclomatic-population|threshold-override|hotspot|change-coupling|file-score|refactoring-target):/d'"`
}

export default defineConfig({
	create: {
		templates: [
			{description: 'Create a Deslop server with web and iPhone clients', name: 'app', template: './tools/create/app'}
		]
	},
	fmt: {
		arrowParens: 'avoid',
		bracketSpacing: false,
		ignorePatterns: ['**/*.gen.ts'],
		objectWrap: 'collapse',
		printWidth: 120,
		semi: false,
		singleQuote: true,
		sortImports: {
			customGroups: [
				{elementNamePattern: ['@effect/**'], groupName: 'effectPackages', selector: 'external'},
				{elementNamePattern: ['effect'], groupName: 'effect', selector: 'external'},
				{elementNamePattern: ['@deslop/**'], groupName: 'workspace', selector: 'internal'},
				{elementNamePattern: ['@/**', '#*', '~/**'], groupName: 'aliases', selector: 'internal'}
			],
			groups: [
				['side_effect', 'side_effect_style'],
				{newlinesBetween: true},
				'builtin',
				{newlinesBetween: true},
				'effectPackages',
				'effect',
				{newlinesBetween: true},
				'external',
				{newlinesBetween: true},
				'workspace',
				{newlinesBetween: true},
				'aliases',
				{newlinesBetween: true},
				'parent',
				'sibling',
				'index'
			],
			internalPattern: ['@/', '~/', '#', '@deslop/']
		},
		sortPackageJson: {sortScripts: true},
		trailingComma: 'none',
		useTabs: true
	},
	lint: {
		env: {browser: true, builtin: true, node: true},
		extends: [lint, repository],
		ignorePatterns: ['**/*.gen.ts', 'agents/**']
	},
	run: {
		tasks: {
			analysis: {
				command: [
					findings(),
					// Catch a smaller third copy across folders without coupling pairs of similar-looking operations.
					findings('duplication --min-tokens 42 --min-lines 1 --min-occurrences 3 --skip-local'),
					// Fallow 4 does not include security, the production-only graph or CSS in its combined run.
					// Gate the v4 defaults, not legacy candidates. Keep evidence out of public logs; run fallow security locally for details.
					`bash -o pipefail -c "fallow security --format json --quiet | jq -e 'if .summary.total_findings == 0 then true else .summary | halt_error(1) end' > /dev/null"`,
					// Production mode drops the test files, so it reports only files and dependencies that tests alone keep alive; an export a test drives is a seam.
					'RUST_LOG=error fallow dead-code --production --only-rules unused-file,unused-deps,misplaced-deps --format compact --fail-on-findings --quiet',
					findings('health --css --only-rules css-duplicate-block,css-token-drift')
				]
			},
			build: [
				// Portfolio dates the apps from git's history, which Vite+ does not follow: cached, it would keep old dates.
				// The linter goes before the apps, as the phones' exports list its folder.
				'vp run --filter @deslop/lint --filter @deslop/portfolio build',
				// Each app's own steps run again only when something they read has changed.
				"vp run --cache --filter './apps/*' --filter '!@deslop/portfolio' build"
			],
			check: {command: 'deslop-lint check', dependsOn: ['analysis', 'source']},
			source: {command: 'vp check'}
		}
	},
	staged: {'*': 'vp check --no-error-on-unmatched-pattern'},
	test: {
		// The token test reads the one token sheet as text.
		css: {include: [/\/web\/tokens\.css/u]},
		hookTimeout: 30_000,
		projects: [
			{extends: true, test: {experimental: {viteModuleRunner: false}, include: [NATIVE], name: 'native'}},
			{extends: true, test: {exclude: [NATIVE], include: ['{apps,packages,tools}/*/src/**/*.test.ts'], name: 'vite'}}
		],
		reporters: ['dot'],
		silent: 'passed-only',
		testTimeout: 120_000
	}
})
