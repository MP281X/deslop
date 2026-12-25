import type {VariantId} from '#room/contract.ts'

// What every variant of every axis has: the name the game keeps, and the word in the dev menu.
export type Variant = {readonly id: VariantId; readonly name: string}
