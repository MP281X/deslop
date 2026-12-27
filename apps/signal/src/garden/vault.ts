export const VAULT_VERTEX = `
	out vec3 D;
	void main(){
		D=position;
		vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.);
		gl_Position=p.xyww;
	}
`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- `vec3 d` and `vec4 h` are names in a shader, not days and hours.
export const VAULT_FRAGMENT = `
	uniform sampler2D uVault;
	in vec3 D;
	out vec4 o;
	void main(){
		vec3 d=normalize(D);
		float a=atan(d.x,-d.z);
		vec2 uv=vec2(.548+a*.95493,clamp(.625-asin(d.y)*.94,0.,1.));
		vec3 c=texture(uVault,uv).rgb;
		c=mix(c,vec3(.069,.099,.192),.79*smoothstep(.04,.40,d.y-.45*d.x)*smoothstep(-.28,.6,-d.z));
		c=mix(c,vec3(.275,.33,.46),smoothstep(.49,1.32,d.y)*.82);
		o=vec4(c,1.);
	}
`
