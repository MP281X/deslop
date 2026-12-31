// Whether a tree may reach between the lens and him, or who he fights. Only these are drawn by the program that can open
// them: a program that can throw a point away also paints much of what is hidden.
fn blocks(at:vec4f,spread:f32)->bool{
 if(at.w<OAK||at.w>BIRCH){return false;}
 let me=frame.hero.xz-frame.eye.xz;
 for(var j=0;j<2;j++){
  let d=me+frame.fight.xy*f32(j);
  let p=at.xz-frame.eye.xz;
  if(distance(p,d*saturate(dot(p,d)/max(dot(d,d),.01)))<1.4+.5*spread){return true;}
 }
 return false;
}
