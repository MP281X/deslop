import {Schema} from 'effect'

export const IPHONE_EXPORT_DIRECTORY = 'dist/iphone'

type Asset = typeof Asset.Type
const Asset = Schema.Struct({
	contentType: Schema.String,
	fileExtension: Schema.String,
	hash: Schema.String,
	key: Schema.String,
	path: Schema.String
})

export type IPhoneExport = typeof IPhoneExport.Type
export const IPhoneExport = Schema.fromJsonString(
	Schema.Struct({
		assets: Schema.Array(Asset),
		createdAt: Schema.String,
		extra: Schema.Struct({expoClient: Schema.Record(Schema.String, Schema.Unknown)}),
		id: Schema.String,
		launchAsset: Asset,
		runtimeVersion: Schema.NonEmptyString
	})
)
