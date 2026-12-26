import {Function} from 'effect'

// Where the three worlds paint the same people differently.
import type {WorldId} from '#places/list.ts'
import type {Light} from '#stage/drawing.ts'

export type Tint = {
	// Shader lines that change the enemy's bronze.
	readonly bronze: string
	readonly ember: string
	// From the plain colour to this world's light.
	readonly finish: (light: Light) => string
	readonly knuckle: string
	// What the band under his chin is painted as.
	readonly scarf: number
}

export const TINTS: Readonly<Record<WorldId, Tint>> = {
	foundry: {
		bronze: '',
		ember: 'vec3(1.,.581,.127)',
		finish: light => light.finish,
		knuckle: 'vec3(.966,.766,.548)',
		scarf: 24
	},
	garden: {
		bronze: `if(k<29.){float L=dot(c,vec3(.31,.56,.13));c=mix(c,L*(k==24.||k==25.?vec3(1.48,.57,.44):vec3(.68,1.19,1.02)),.78);}`,
		ember: 'vec3(1.,.581,.127)',
		finish: Function.constant(`float depth=distance(cameraPosition,world);
				float skyLight=smoothstep(-.32,.14,dot(n,normalize(vec3(-.74,.65,-.07))));
				vec3 tone=vec3(.083,.103,.155)+c*mix(vec3(.64,.79,.91),vec3(1.09,1.04,.94),skyLight);
				if(dress<4.){
					float l=clamp(dot(tone,vec3(.29,.57,.14)),.0,1.);
					vec3 cloth=dress==2.?vec3(.38,.91,.74):dress==1.?vec3(1.,.51,.37):vec3(1.,.71,.26);
					vec3 wash=k==4.||k==20.||k==21.?vec3(1.,.89,.71):k==0.||k==7.||k==6.?vec3(.95,.59,.403):cloth;
					float sun=smoothstep(-.74,.61,dot(n,normalize(vec3(-.72,.69,.38))));
					float edge=pow(1.-clamp(dot(n,eye),0.,1.),2.);
					tone=mix(tone,wash*(.50+.32*sun+.37*l),.64)+vec3(.062,.047,.048);
					tone+=edge*vec3(.29,.215,.08)*sun;
					if(k==0.)tone=mix(tone,c*1.35,.49);
				}
				if(dress==4.&&k!=31.&&signal<.5){float l=dot(tone,vec3(.31,.53,.16));tone=mix(tone,l*(k==24.||k==25.?vec3(1.45,.84,.64):vec3(.84,1.23,1.15)),.54);}
				c=mix(tone,vec3(.94,.94,.98),.87*smoothstep(8.,30.,depth));`),
		knuckle: 'vec3(.966,.766,.548)',
		scarf: 24
	},
	harbour: {
		bronze: `if(k==24.||k==30.){float wet=c.r;c=mix(vec3(.012,.029,.045),vec3(.158,.24,.247),smoothstep(.17,.79,wet))*(.57+.43*key)+vec3(.61,.55,.42)*smoothstep(.86,1.14,wet);}
				if(k==27.)c=vec3(.96,.078,.023)*(.52+.57*min(c.r,1.));`,
		ember: 'vec3(1.,.235,.072)',
		finish: light => `${light.finish}
				if(dress<4.){
					float v=dot(c,vec3(.32,.54,.14));
					c=mix(vec3(.026,.057,.074),vec3(1.,.839,.575),v)*.64;
				}`,
		knuckle: 'vec3(.419,.509,.489)',
		scarf: 27
	}
}
