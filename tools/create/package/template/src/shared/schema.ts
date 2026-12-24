import {Schema, pipe} from 'effect'

export const ItemId = pipe(Schema.NonEmptyString, Schema.brand('TemplatePackageItemId'))
