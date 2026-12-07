import {Schema, pipe} from 'effect'

export type ItemId = typeof ItemId.Type
export const ItemId = pipe(Schema.NonEmptyString, Schema.brand('TemplatePackageItemId'))
