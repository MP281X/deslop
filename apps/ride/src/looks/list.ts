// How the picture looks: the sky above it, and whether it is painted or only drawn. Another sky is one line here and its colours in weather.ts.
import {VariantId} from '#room/contract.ts'

export type LookVariant = {readonly id: VariantId; readonly name: string}

export const INK = VariantId.make('ink')

export const LOOKS: readonly LookVariant[] = [
	{id: VariantId.make('colour'), name: 'Colour'},
	{id: INK, name: 'Ink'}
]

export const SKIES: readonly LookVariant[] = [
	{id: VariantId.make('sun'), name: 'Sun'},
	{id: VariantId.make('rain'), name: 'Rain'},
	{id: VariantId.make('night'), name: 'Night'}
]
