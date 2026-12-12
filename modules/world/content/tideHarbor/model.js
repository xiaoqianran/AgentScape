import * as T from 'three';

export const wood = 0x914e31, dark = 0x492d30, honey = 0xd88a45, ivory = 0xffe5ae;
export const jade = 0x168b89, red = 0xe55032, gold = 0xffb733, glass = 0x184966;
export const { PI, cos, sin } = Math;

export function model(root) {
  let seed = 9137;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const material = new T.MeshStandardMaterial({ roughness: .79, flatShading:true, side:T.DoubleSide });
  const geometries = new Map();
  const batches = new Map();
  const pen = new T.Object3D();
  function group(parent, name, x=0,y=0,z=0) {
    const g = new T.Group();
    g.name = name;
    g.position.set(x,y,z);
    parent.add(g);
    return g;
  }
  // Batch by local moving assembly and primitive. Colours are per instance.
  function draw(parent, key, create, color, x,y,z, w,h,d, rotation=[]) {
    if (!geometries.has(key)) geometries.set(key,create());
    if (!batches.has(parent)) batches.set(parent,new Map());
    const shapes = batches.get(parent);
    if (!shapes.has(key)) shapes.set(key,[]);
    pen.position.set(x,y,z);
    pen.scale.set(w,h,d);
    if (rotation.isQuaternion) pen.quaternion.copy(rotation);
    else pen.rotation.set(rotation[0]||0,rotation[1]||0,rotation[2]||0);
    pen.updateMatrix();
    shapes.get(key).push([pen.matrix.clone(), new T.Color(color)]);
  }
  const box = (g,c,...args) => draw(g,'beam',()=>new T.BoxGeometry(),c,...args);
  const rock = (g,c,...args) => draw(g,'stone',()=>new T.DodecahedronGeometry(1),c,...args);
  function tube(g,c,x,y,z,r,h,top=r,n=12,rotation) {
    const ratio = top/r;
    draw(g,'round'+n+':'+ratio.toFixed(3),()=>new T.CylinderGeometry(ratio,1,1,n),c,x,y,z,r,h,r,rotation);
  }
  function ring(g,c,x,y,z,r,t,rotation) {
    const ratio=t/r;
    draw(g,'rim'+ratio.toFixed(3),()=>new T.TorusGeometry(1,ratio,6,32),c,x,y,z,r,r,r,rotation);
  }
  function beam(g,c,a,b,width,depth=width) {
    const start=new T.Vector3(...a), end=new T.Vector3(...b);
    const mid=start.clone().lerp(end,.5), axis=end.sub(start);
    const length=axis.length();
    box(g,c,...mid.toArray(),width,length,depth,new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),axis.normalize()));
  }
  function rope(g,c,a,b,sag,width=.024) {
    let last=a;
    for(let i=1;i<=12;i++) {
      const t=i/12;
      const next=a.map((v,k)=>v+(b[k]-v)*t);
      next[1]-=4*t*(1-t)*sag;
      beam(g,c,last,next,width);
      last=next;
    }
  }
  function finish() {
    for(const [parent,shapes] of batches) for(const [key,entries] of shapes) {
      const mesh=new T.InstancedMesh(geometries.get(key),material,entries.length);
      entries.forEach(([matrix,color],i)=>{mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,color);});
      mesh.name=parent.name+' · '+key;
      mesh.userData.navigationIgnore=true;
      mesh.castShadow=mesh.receiveShadow=true;
      parent.add(mesh);
    }
    batches.clear();
  }
  return {root,box,rock,tube,ring,group,beam,rope,random,draw,finish};
}
