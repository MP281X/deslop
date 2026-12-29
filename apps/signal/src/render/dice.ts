// Throws that are the same on every device: a drawing begins with its number and is always the same drawing.
export function xor(a: number, b: number) {
	// oxlint-disable-next-line eslint/no-bitwise -- Bits of two whole numbers have no other way to be mixed; everything that throws dice from places mixes them here.
	return a ^ b
}
