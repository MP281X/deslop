import {Schema} from 'effect'

import {AppVersion} from '#shared/schema.ts'

// Beside the server's bundle, so a release carries both.
export const IPHONE_EXPORT = 'dist/iphone'

export class IPhoneAsset extends Schema.Class<IPhoneAsset, {readonly brand: unique symbol}>('runtime/IPhoneAsset')({
	contentType: Schema.String,
	fileExtension: Schema.String,
	hash: Schema.String,
	key: Schema.String,
	path: Schema.String
}) {}

// What a phone says of itself when it could not read its server: the JavaScript it runs, and the native build that holds it.
export class IPhoneRunning extends Schema.Class<IPhoneRunning, {readonly brand: unique symbol}>(
	'@deslop/runtime/shared/IPhoneRunning'
)({
	bundle: Schema.OptionFromOptionalKey(AppVersion),
	native: AppVersion,
	runtime: Schema.String,
	update: Schema.OptionFromOptionalKey(Schema.String)
}) {}

// How that phone stands to the release its server runs. `TestFlight` holds a native build that can run the server's JavaScript.
export class IPhoneStanding extends Schema.Class<IPhoneStanding, {readonly brand: unique symbol}>(
	'@deslop/runtime/shared/IPhoneStanding'
)({
	standing: Schema.Literals(['Coming', 'Ready', 'Same', 'TestFlight']),
	testFlight: Schema.OptionFromOptionalKey(Schema.String),
	// The JavaScript this server would send.
	update: Schema.String
}) {}

// What a build knows of its JavaScript and pictures, by the names Expo's update protocol gives them.
export const IPhoneExport = Schema.fromJsonString(
	Schema.Struct({
		assets: Schema.Array(IPhoneAsset),
		launchAsset: IPhoneAsset,
		runtimeVersion: Schema.String.check(Schema.isPattern(/^[\da-f]{64}$/u))
	})
)
