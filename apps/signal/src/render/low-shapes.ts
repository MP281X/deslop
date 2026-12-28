// The forms of the town, then their lower-detail variants, always in the
// same order for the worker's draw slots and the device's index buffers.
import {Array} from 'effect'

import type {BlockModel} from './pack.ts'

export function lowShapes(models: readonly BlockModel[]) {
	return Array.flatMap(models, (model, of) => Array.map(model.levels, (form, level) => ({...form, level, of})))
}
