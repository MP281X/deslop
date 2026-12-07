import {Array, Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'

import {appFile} from '#lib/app-file.ts'
import {matches} from '#lib/ast.ts'

const ROOT_FILE = /^(?:app\.config\.ts|fingerprint\.config\.js|metro\.config\.ts|vite\.config\.ts)$/u
const NATIVE_FILE =
	/^src\/(?:modules\/[^/]+-native\/plugins\.ts|targets\/(?:activities|share)\/expo-target\.config\.js)$/u
// Folders whose files are not source the layout governs.
const OUTSIDE_SRC = /^(?:\.expo|bin|dist|ios|node_modules|public)\//u
const APP_FILE = /^src\/(?:app|contracts|reads|server)(?:\.test)?\.ts$/u
const HOST_ENTRY = /^src\/(?:iphone\/main\.ts|web\/(?:main\.ts|icon\.svg|apple-touch-icon\.png))$/u
const HOST_FOLDER = /^src\/(?:iphone|web)\//u
const SRC_FILE = /^src\/[^/]+$/u
const LAYER_FOLDER =
	/^src\/(?:client|common|components|helpers|hooks|lib|models|pages|routes|screens|server|services|shared|stores|types|utils)\//u
const FEATURE_FILE = /^src\/[^/]+\/[^/]+$/u
const GENERIC_FILE = /^src\/[^/]+\/(?:common|constants|helpers|index|lib|types|utils)(?:\.test|\.d)?\.[cm]?[jt]sx?$/u

function problemWith(relative: string) {
	if (matches(ROOT_FILE)(relative) || matches(OUTSIDE_SRC)(relative)) return undefined
	if (!String.includes(relative, '/')) return "Keep the app's root to its configuration; code lives in src."
	if (matches(APP_FILE)(relative) || matches(HOST_ENTRY)(relative) || matches(NATIVE_FILE)(relative)) return undefined
	if (matches(HOST_FOLDER)(relative)) {
		return 'Keep only main.ts in src/web and src/iphone: the runtime shell supplies sign-in, origin, session and router, and each screen has one web view and one iPhone view in its feature folder.'
	}
	if (!matches(/^src\//u)(relative)) return 'Keep code in src.'
	if (matches(SRC_FILE)(relative)) {
		return "Keep src to server.ts, app.ts, reads.ts and contracts.ts, the host entries and feature folders; each screen's web.ts and iphone.ts sit in its feature folder."
	}
	if (matches(LAYER_FOLDER)(relative)) {
		return 'Group by feature, not by layer: give each feature one folder directly under src.'
	}
	if (!matches(FEATURE_FILE)(relative)) {
		return 'Keep a feature folder flat: its files sit directly in it, with no folders of their own.'
	}
	if (matches(GENERIC_FILE)(relative)) {
		return 'Name this file for its topic; a feature holds contract, server, handlers, migrations, screen, web and iphone, and a few files named for what they do, each beside its test.'
	}
	return undefined
}

export const appLayout = defineRule({
	create: context => ({
		Program: node => {
			const message = pipe(
				appFile(context.filename, Array.filter(context.options, Predicate.isString)),
				Option.flatMapNullishOr(problemWith),
				Option.getOrUndefined
			)
			if (message !== undefined) context.report({message, node})
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [{'sample.ts': 'export function remaining(limit: number, used: number) { return limit - used }'}],
				rejected: [
					{
						'apps/scope/src/lib/utils.ts': `export function remaining(limit: number, used: number) { return limit - used }`
					}
				]
			}
		},
		// The apps not yet moved to the layout, by folder name; every other app and the template must follow it.
		schema: {items: {type: 'string'}, type: 'array', uniqueItems: true},
		type: 'problem'
	}
})
