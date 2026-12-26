// press.c: a picture pressed to a quarter for the phone's chip (ASTC 4x4, sRGB), with all its smaller sizes, in a helper beside the page. 8 steps between two free colours per 4x4 pixels.
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32; typedef unsigned long long u64;
#define MOST (2048 * 2048)
static u8 in[MOST * 4], out[MOST * 4 / 3 + 512]; static u16 lin[256]; static u8 back[16384]; static int ready;
u8 *room(void) { return in; }
u8 *pressed(void) { return out; }
static void tables(void) { // light adds up in straight numbers, not in screen numbers
	for (int i = 0; i < 256; i++) { double c = i / 255., l; if (c <= .04045) l = c / 12.92; else { double x = (c + .055) / 1.055, y = 1, q = x * x; for (int k = 0; k < 40; k++) { double z = y * y * y * y; y -= (z * y - q) / (5 * z); } l = q * y; } lin[i] = (u16)(l * 65535 + .5); }
	int k = 0; for (int i = 0; i < 16384; i++) { int v = i * 4 + 2; while (k < 255 && v > (lin[k] + lin[k + 1]) / 2) k++; back[i] = k; } ready = 1; }
static void block(const u8 *p, int w, int h, int bx, int by, u8 *o) {
	float c[3][16], m[3] = {0, 0, 0}; for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) { int X = bx + x < w ? bx + x : w - 1, Y = by + y < h ? by + y : h - 1; const u8 *q = p + (Y * w + X) * 4; for (int k = 0; k < 3; k++) c[k][y * 4 + x] = q[k]; }
	for (int k = 0; k < 3; k++) { float s = 0; for (int i = 0; i < 16; i++) s += c[k][i]; m[k] = s / 16; for (int i = 0; i < 16; i++) c[k][i] -= m[k]; }
	float rr = 0, gg = 0, bb = 0, rg = 0, rb = 0, gb = 0; for (int i = 0; i < 16; i++) { float r = c[0][i], g = c[1][i], b = c[2][i]; rr += r * r; gg += g * g; bb += b * b; rg += r * g; rb += r * b; gb += g * b; }
	float a[3]; if (rr >= gg && rr >= bb) a[0] = rr, a[1] = rg, a[2] = rb; else if (gg >= bb) a[0] = rg, a[1] = gg, a[2] = gb; else a[0] = rb, a[1] = gb, a[2] = bb;
	for (int k = 0; k < 4; k++) { float x = a[0] * rr + a[1] * rg + a[2] * rb, y = a[0] * rg + a[1] * gg + a[2] * gb, z = a[0] * rb + a[1] * gb + a[2] * bb, l = x < 0 ? -x : x, v = y < 0 ? -y : y, n = z < 0 ? -z : z; if (v > l) l = v; if (n > l) l = n; l = 1 / (l + 1e-9f); a[0] = x * l; a[1] = y * l; a[2] = z * l; }
	float l2 = a[0] * a[0] + a[1] * a[1] + a[2] * a[2], t[16], lo = 1e9f, hi = -1e9f; for (int i = 0; i < 16; i++) t[i] = c[0][i] * a[0] + c[1][i] * a[1] + c[2][i] * a[2]; for (int i = 0; i < 16; i++) { if (t[i] < lo) lo = t[i]; if (t[i] > hi) hi = t[i]; }
	int e[2][3], s[2] = {0, 0}; l2 = 1 / (l2 + 1e-9f); for (int k = 0; k < 3; k++) for (int z = 0; z < 2; z++) { float v = m[k] + a[k] * (z ? hi : lo) * l2 + .5f; int q = v < 0 ? 0 : v > 255 ? 255 : (int)v; e[z][k] = q; s[z] += q; }
	int f = s[1] < s[0]; float d[3], dd = 0, d0 = 0; for (int k = 0; k < 3; k++) { d[k] = e[!f][k] - e[f][k]; dd += d[k] * d[k]; d0 += (m[k] - e[f][k]) * d[k]; } dd = dd > 0 ? 7 / dd : 0;
	u64 W = 0; for (int i = 0; i < 16; i++) { float v = (c[0][i] * d[0] + c[1][i] * d[1] + c[2][i] * d[2] + d0) * dd + .5f; u64 q = v < 0 ? 0 : v > 7 ? 7 : (int)v; q = (q & 1) << 2 | (q & 2) | q >> 2; W |= q << (61 - i * 3); }
	u64 A = 0x53 | 8 << 13; u64 E = 0; for (int k = 0; k < 3; k++) E |= (u64)e[f][k] << (16 * k) | (u64)e[!f][k] << (16 * k + 8); A |= E << 17; W |= E >> 47; ((u64 *)o)[0] = A; ((u64 *)o)[1] = W; }
/** Presses w by h pixels lying in room(); all sizes one behind the other in pressed(). Gives the bytes in all. */
int press(int w, int h) {
	if (!ready) tables(); u8 *o = out; for (;;) {
		for (int y = 0; y < h; y += 4) for (int x = 0; x < w; x += 4, o += 16) block(in, w, h, x, y, o); if (w == 1 && h == 1) return (int)(o - out);
		int W = w > 1 ? w / 2 : 1, H = h > 1 ? h / 2 : 1, dx = w > 1 ? 4 : 0, dy = h > 1 ? w * 4 : 0; u8 *q = in; for (int y = 0; y < H; y++) for (int x = 0; x < W; x++, q += 4) { const u8 *p = in + (y * (h > 1 ? 2 : 1) * w + x * (w > 1 ? 2 : 1)) * 4; int r = lin[p[0]] + lin[p[dx]] + lin[p[dy]] + lin[p[dx + dy]], g = lin[p[1]] + lin[p[dx + 1]] + lin[p[dy + 1]] + lin[p[dx + dy + 1]], b = lin[p[2]] + lin[p[dx + 2]] + lin[p[dy + 2]] + lin[p[dx + dy + 2]]; q[0] = back[r >> 4]; q[1] = back[g >> 4]; q[2] = back[b >> 4]; } w = W; h = H; } }
