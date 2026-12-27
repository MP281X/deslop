import {String} from 'effect'

// Bundle identifier segments start with a letter, so each `-` of a kebab-case app name becomes `.x`.
export type Segments<Name extends string> = Name extends `${infer Head}-${infer Tail}`
	? `${Head}.x${Segments<Tail>}`
	: Name

export type BundleIds<Id extends string> = {readonly dev: `${Id}.dev`; readonly release: Id}

// An app's iPhone bundle ids: the release app and its Simulator build.
export function bundleIds<const Name extends string>(app: Name): BundleIds<`xyz.mp281x.${Segments<Name>}`>
export function bundleIds(app: string): BundleIds<string> {
	const release = `xyz.mp281x.${String.replaceAll(app, '-', '.x')}`
	return {dev: `${release}.dev`, release}
}
