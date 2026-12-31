// Display pigments are packed RGB, just like cloak dyes. Bone signals a
// neutral mark, vermilion an action or warning, blood what is left of an enemy, teal water and GPU time.
export const Ink = {Black: 0x17_13_1b, Blood: 0x9c_2b_1d, Bone: 0xfb_f6_ea, Red: 0xe2_43_1e, Teal: 0x2f_8a_84} as const
export const INK = `#${Ink.Black.toString(16)}`
export const WHITE = `#${Ink.Bone.toString(16)}`
export const RED = `#${Ink.Red.toString(16)}`
export const TEAL = `#${Ink.Teal.toString(16)}`
export const BONE = '#ebe2d1'
export const GREY = '#9c8f7d'
export const SHADE = '#b9ad99'
export const SHADOW = `${INK}66`
export const OCHRE = '#a8641c'
export const SEPIA = '#463329'

// Full widths in points, except lettering which follows the capital size.
export const WEIGHT = {edge: 3.2, fine: 1.6, hair: 0.8, letter: 1.2, rule: 2.2, wash: 12} as const
