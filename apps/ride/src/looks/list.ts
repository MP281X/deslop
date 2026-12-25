// Available looks. Adding a look is one file and one line here.
import {VariantId} from '#room/contract.ts'

export type LookVariant = {readonly id: VariantId; readonly name: string}

export const LOOKS: readonly LookVariant[] = [{id: VariantId.make('ink-paint'), name: 'Ink & Paint'}]
