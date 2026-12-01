import {Effect, Schema, pipe} from 'effect'

import {Digest} from 'effect/crypto'

// Keep only the identity of a rejected payload, not a second copy of its text.
export const payloadFingerprints = Effect.map(
	Digest.Digest,
	digest => (payload: object) =>
		pipe(
			Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(payload),
			Effect.map(text => new TextEncoder().encode(text)),
			Effect.flatMap(bytes => digest.digestHex(Digest.sha256, bytes))
		)
)
