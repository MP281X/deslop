import {Schema} from 'effect'

// Beside the server's bundle, so a release carries both.
export const IPHONE_EXPORT = 'dist/iphone'

export class IPhoneAsset extends Schema.Class<IPhoneAsset, {readonly brand: unique symbol}>('runtime/IPhoneAsset')({
	contentType: Schema.String,
	fileExtension: Schema.String,
	hash: Schema.String,
	key: Schema.String,
	path: Schema.String
}) {}

// What a build knows of its JavaScript and pictures, by the names Expo's update protocol gives them.
export const IPhoneExport = Schema.fromJsonString(
	Schema.Struct({
		assets: Schema.Array(IPhoneAsset),
		launchAsset: IPhoneAsset,
		runtimeVersion: Schema.String.check(Schema.isPattern(/^[\da-f]{64}$/u))
	})
)
