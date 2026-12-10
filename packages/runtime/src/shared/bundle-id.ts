import {String} from 'effect'

// Bundle identifier segments start with a letter, so each `-` of a kebab-case app name becomes `.x`.
export type Segments<Name extends string> = Name extends `${infer Head}-${infer Tail}`
	? `${Head}.x${Segments<Tail>}`
	: Name

export type BundleIds<Id extends string> = {
	readonly dev: `${Id}.dev`
	readonly devDev: `${Id}.dev.dev`
	readonly release: Id
}

// An app's iPhone bundle ids: the release app, its development variant, and that variant on the Simulator, which adds another `.dev`.
export function bundleIds<const Name extends string>(app: Name): BundleIds<`xyz.mp281x.${Segments<Name>}`>
export function bundleIds(app: string): BundleIds<string> {
	const release = `xyz.mp281x.${String.replaceAll(app, '-', '.x')}`
	return {dev: `${release}.dev`, devDev: `${release}.dev.dev`, release}
}
