import {Array, Predicate} from 'effect'

import {Vector4} from 'three'

import type {Foe} from '#rules/foe.ts'
import {flood} from '#rules/ink.ts'
import {WHOLE} from '#rules/threshold.ts'
import {DT} from '#rules/timings.ts'

export const tide = {
	clock: {value: 0},
	flood: {value: -4},
	scars: {value: Array.makeBy(8, () => new Vector4(0, 0, 0, -10))},
	slabs: {value: new Float32Array(12)}
}
export function wash(foe: Foe, floor: readonly number[]) {
	tide.clock.value = foe.ink * DT
	tide.flood.value = flood(foe)
	tide.slabs.value.set(WHOLE)
	tide.slabs.value.set(floor)
	Array.forEach(tide.scars.value, (point, i) => {
		const scar = foe.scars[i]
		if (Predicate.isUndefined(scar)) point.set(0, 0, 0, -10)
		else point.set(scar[0], scar[1], scar[2], scar[3] * DT)
	})
}

export const field = `
uniform float clock,flood;
uniform vec4 scars[8];
float reach(vec3 w){
 vec2 q=(w.xz-vec2(9.,-39.))*vec2(1.,.52);
 float r=length(q)-.36*q.x;
 return flood-min(39.,r+abs(w.y-2.)*.19);
}
float slice(vec2 p){
 float h=-10.;
 for(int i=0;i<8;i++){
 vec4 c=scars[i];float t=clock-c.w;
 if(t>2.6)continue;
 vec2 v=p-c.xy;float r=length(v);
 float front=dot(v,vec2(sin(c.z),cos(c.z)));
 float arm=dot(v,vec2(cos(c.z),-sin(c.z)));
 float sweep=clamp(t*6.,0.,1.);
 float width=1.43*sweep*clamp((2.6-t)/1.4,0.,1.);
 h=max(h,min(min(front+.27*r-.085*arm*arm,arm+(sweep*2.-1.)*5.),width-abs(r-1.9)));
 }
 return h;
}`
