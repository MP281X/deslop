// Portable deterministic simulation arithmetic (byte-exact port of lab/exact.js = lab/kept/88-net/math.js).
// No host transcendental or fractional **; bit-identical across Node, Bun and WebKit.
import {MutableRef, Number} from 'effect'

const HALF = Math.PI / 2
const QUARTER = Math.PI / 4
const BITS = new DataView(new ArrayBuffer(8))

export function exactHypot(x: number, y: number, z = 0, w = 0) {
	// oxlint-disable-next-line unicorn/prefer-modern-math-apis -- Host Math.hypot varies across JS engines; lab/exact.js uses sqrt.
	return Math.sqrt(x * x + y * y + z * z + w * w)
}

function circle(raw: number, offset: number) {
	if (!(raw > -Infinity && raw < Infinity)) return 0 / 0
	const x = Math.abs(raw) > 1e6 ? raw % (2 * Math.PI) : raw
	const n = Number.round(x * 0.6366197723675814, 0)
	// oxlint-disable-next-line eslint/no-bitwise -- Exact quadrant index mod 4 from lab/exact.js.
	const q = (n + offset) & 3
	const a = x - n * 1.5707963267341256 - n * 6.077100506506192e-11
	const t = a * a
	const v =
		q % 2 === 0
			? a *
				(1 +
					t *
						(-1 / 6 +
							t *
								(1 / 120 +
									t *
										(-1 / 5040 +
											t *
												(1 / 362_880 +
													t *
														(-1 / 39_916_800 +
															t * (1 / 6_227_020_800 + t * (-1 / 1_307_674_368_000 + t / 355_687_428_096_000))))))))
			: 1 +
				t *
					(-1 / 2 +
						t *
							(1 / 24 +
								t *
									(-1 / 720 +
										t *
											(1 / 40_320 +
												t *
													(-1 / 3_628_800 +
														t * (1 / 479_001_600 + t * (-1 / 87_178_291_200 + t / 20_922_789_888_000)))))))
	return q < 2 ? v : -v
}

export function exactSin(x: number) {
	return x === 0 ? x : circle(x, 0)
}

export function exactCos(x: number) {
	return x === 0 ? 1 : circle(x, 1)
}

export function exactTan(x: number) {
	return exactSin(x) / exactCos(x)
}

function oddSeries19(t: number) {
	return (
		1 +
		t *
			(1 / 3 +
				t * (1 / 5 + t * (1 / 7 + t * (1 / 9 + t * (1 / 11 + t * (1 / 13 + t * (1 / 15 + t * (1 / 17 + t / 19))))))))
	)
}

function atanFold(r: number) {
	const fold = r > 0.41421356237309503
	const u = fold ? Number.decrement(r) / Number.increment(r) : r
	const t = -u * u
	const lo = oddSeries19(t)
	const hi =
		1 / 21 +
		t *
			(1 / 23 +
				t * (1 / 25 + t * (1 / 27 + t * (1 / 29 + t * (1 / 31 + t * (1 / 33 + t * (1 / 35 + t * (1 / 37 + t / 39))))))))
	const t2 = t * t
	const t4 = t2 * t2
	return (fold ? QUARTER : 0) + u * (lo + t4 * t4 * t2 * hi)
}

export function exactAtan2(y: number, x: number) {
	if (y === 0) {
		if (x < 0 || 1 / x === -Infinity) return 1 / y < 0 ? -Math.PI : Math.PI
		return x <= Infinity ? y : 0 / 0
	}
	const a = Math.abs(x)
	const b = Math.abs(y)
	const acute = b > a ? HALF - atanFold(a / b) : atanFold(b / a)
	const base = a === b ? QUARTER : acute
	const angle = x < 0 ? Math.PI - base : base
	return y < 0 ? -angle : angle
}

export function exactAtan(x: number) {
	return x === 0 ? x : exactAtan2(x, 1)
}

export function exactAsin(x: number) {
	return exactAtan2(x, Math.sqrt((1 - x) * Number.increment(x)))
}

export function exactAcos(x: number) {
	return exactAtan2(Math.sqrt((1 - x) * Number.increment(x)), x)
}

function scalePow2(k: number) {
	// oxlint-disable-next-line eslint/no-bitwise -- IEEE-754 float64 exponent bits for exact 2^k scaling.
	BITS.setUint32(0, (k + 1023) << 20)
	BITS.setUint32(4, 0)
	return BITS.getFloat64(0)
}

export function exactExp(x: number) {
	if (x > 709.782712893384) return Infinity
	if (x < -745.1332191019411) return 0
	const k = Number.round(x * Math.LOG2E, 0)
	const r = x - k * 0.6931471803691238 - k * 1.9082149292705877e-10
	const v =
		1 +
		r *
			(1 +
				r *
					(1 / 2 +
						r *
							(1 / 6 +
								r *
									(1 / 24 +
										r *
											(1 / 120 +
												r *
													(1 / 720 +
														r *
															(1 / 5040 +
																r *
																	(1 / 40_320 +
																		r *
																			(1 / 362_880 +
																				r *
																					(1 / 3_628_800 +
																						r * (1 / 39_916_800 + r * (1 / 479_001_600 + r / 6_227_020_800))))))))))))
	if (k < -1022) return v * scalePow2(k + 54) * scalePow2(-54)
	return k > 1023 ? v * 2 * scalePow2(1023) : v * scalePow2(k)
}

export function exactLog(raw: number) {
	if (raw === 0) return -Infinity
	if (!(raw > 0)) return 0 / 0
	if (raw === Infinity) return Infinity
	const subnormal = raw < 2.2250738585072014e-308
	const x = subnormal ? raw * 18_014_398_509_481_984 : raw
	BITS.setFloat64(0, x)
	const h = BITS.getUint32(0)
	// oxlint-disable-next-line eslint/no-bitwise -- Extract float64 exponent bits.
	const baseK = (subnormal ? -54 : 0) + (h >>> 20) - 1023
	// oxlint-disable-next-line eslint/no-bitwise -- Normalize mantissa into [1, 2).
	BITS.setUint32(0, (h & 1_048_575) | 0x3f_f0_00_00)
	const rawM = BITS.getFloat64(0)
	const hi = rawM > Math.SQRT2
	const m = hi ? rawM * 0.5 : rawM
	const k = hi ? Number.increment(baseK) : baseK
	const u = Number.decrement(m) / Number.increment(m)
	return k * Math.LN2 + 2 * u * oddSeries19(u * u)
}

export function exactPow(base: number, exp: number) {
	if (exp === 0) return 1
	if (Math.floor(exp) === exp && Math.abs(exp) < 2_147_483_648) {
		const acc = MutableRef.make(1)
		const factor = MutableRef.make(base)
		const n = MutableRef.make(Math.abs(exp))
		while (n.current > 0) {
			// oxlint-disable-next-line eslint/no-bitwise -- Binary exponentiation bit test.
			if ((n.current & 1) !== 0) acc.current *= factor.current
			factor.current *= factor.current
			// oxlint-disable-next-line eslint/no-bitwise -- Binary exponentiation shift.
			n.current >>>= 1
		}
		return exp < 0 ? 1 / acc.current : acc.current
	}
	return exactExp(exp * exactLog(base))
}

export function exactTanh(x: number) {
	if (Math.abs(x) < 1e-8) return x
	const f = exactExp(-2 * Math.abs(x))
	return (Math.sign(x) * (1 - f)) / Number.increment(f)
}
