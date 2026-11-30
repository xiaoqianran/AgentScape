import {VISUAL_INPUT_LIMIT} from './VisualChunkSource.js';
const fail=code=>{throw Object.assign(new Error(code),{code});};
const types={char:['getInt8',1],int8:['getInt8',1],uchar:['getUint8',1],uint8:['getUint8',1],short:['getInt16',2],int16:['getInt16',2],ushort:['getUint16',2],uint16:['getUint16',2],int:['getInt32',4],int32:['getInt32',4],uint:['getUint32',4],uint32:['getUint32',4],float:['getFloat32',4],float32:['getFloat32',4],double:['getFloat64',8],float64:['getFloat64',8]};
const integerType=t=>Object.hasOwn(types,t)&&!types[t][0].includes('Float');
const validName=name=>typeof name==='string'&&/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(name)&&!['__proto__','constructor','prototype'].includes(name);

// Static visual tiles are triangle/quad meshes, not arbitrary PLY
// documents. Bound header, elements, list counts and worst-case expansion
// before PLYLoader can allocate arrays or loop on untrusted counts.
export function preflightVisualPLY(bytes,maxGeometryBytes){
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>VISUAL_INPUT_LIMIT)fail('VISUAL_PLY_INPUT_INVALID');
  const prefix=new TextDecoder().decode(bytes.subarray(0,65536));
  const end=/^end_header\r?\n/m.exec(prefix);
  if(!end||!/^ply\r?\n/.test(prefix))fail('VISUAL_PLY_HEADER_INVALID');
  const headerText=prefix.slice(0,end.index+end[0].length);
  const offset=new TextEncoder().encode(headerText).length;
  let format,current;
  const elements=[];
  for(const line of headerText.split(/\r?\n/)){
    const [kind,...args]=line.trim().split(/\s+/);
    if(!kind||['ply','comment','obj_info','end_header'].includes(kind))continue;
    if(kind==='format'){
      if(format||!['ascii','binary_little_endian','binary_big_endian'].includes(args[0])||args[1]!=='1.0')fail('VISUAL_PLY_HEADER_INVALID');
      format=args[0];
    }else if(kind==='element'){
      const [name,count]=args;
      if(!['vertex','face'].includes(name)||elements.some(e=>e.name===name)||!/^\d+$/.test(count)||!Number.isSafeInteger(Number(count)))fail('VISUAL_PLY_HEADER_INVALID');
      current={name,count:Number(count),properties:[]};elements.push(current);
    }else if(kind==='property'){
      if(!current||current.properties.length>=32)fail('VISUAL_PLY_HEADER_INVALID');
      const list=args[0]==='list',name=list?args[3]:args[1],type=list?args[2]:args[0],countType=list?args[1]:null;
      if(!validName(name)||!Object.hasOwn(types,type)||current.properties.some(p=>p.name===name)||
        (list&&(current.name!=='face'||!integerType(countType)||!['vertex_indices','vertex_index','texcoord'].includes(name))))fail('VISUAL_PLY_HEADER_INVALID');
      if(list&&name!=='texcoord'&&!integerType(type))fail('VISUAL_PLY_HEADER_INVALID');
      current.properties.push({name,type,countType,list});
    }else fail('VISUAL_PLY_HEADER_INVALID');
  }
  const vertex=elements.find(e=>e.name==='vertex'),face=elements.find(e=>e.name==='face');
  if(!format||elements[0]!==vertex||!vertex||vertex.count<3||!['x','y','z'].every(name=>vertex.properties.some(p=>p.name===name&&!p.list))||
     face&&face.count&&!face.properties.some(p=>p.list&&['vertex_indices','vertex_index'].includes(p.name)))fail('VISUAL_PLY_HEADER_INVALID');
  const expands=face?.properties.some(p=>p.name==='texcoord'||['red','green','blue','r','g','b'].includes(p.name));
  // 44 bytes/vertex (position/normal/color/UV float32), 24 bytes/quad indices.
  // Per-face data may cause nonindexed expansion.
  const estimate=vertex.count*44+(face?.count||0)*(expands?6*44:24);
  if(!Number.isSafeInteger(estimate)||estimate>maxGeometryBytes)fail('VISUAL_CHUNK_DECODE_LIMIT');
  let cursor=offset;
  const ascii=format==='ascii',tokens=ascii?new TextDecoder().decode(bytes.subarray(offset)).matchAll(/\S+/g):null;
  const view=ascii?null:new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const read=type=>{
    const [method,size]=types[type];
    if(ascii){
      const token=tokens.next().value?.[0];
      if(token==null||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(token))fail('VISUAL_PLY_BODY_INVALID');
      const value=Number(token);
      if(!Number.isFinite(value))fail('VISUAL_PLY_BODY_INVALID');
      if(integerType(type)){
        // PLYLoader uses parseInt for integers. Forbid exponents/fractions
        // so its list lengths cannot disagree with the preflight.
        const signed=!method.includes('Uint'),bits=size*8;
        if(!/^[+-]?\d+$/.test(token)||!Number.isSafeInteger(value)||
          value<(signed?-(2**(bits-1)):0)||value>(signed?2**(bits-1)-1:2**bits-1))fail('VISUAL_PLY_BODY_INVALID');
      }
      return value;
    }
    if(cursor+size>bytes.length)fail('VISUAL_PLY_BODY_INVALID');
    const value=view[method](cursor,format==='binary_little_endian');cursor+=size;
    if(!Number.isFinite(value))fail('VISUAL_PLY_BODY_INVALID');
    return value;
  };
  for(const e of elements)for(let row=0;row<e.count;row++)for(const prop of e.properties){
    if(!prop.list){read(prop.type);continue;}
    const count=read(prop.countType),uv=prop.name==='texcoord';
    if(!Number.isSafeInteger(count)||(uv?![6,8].includes(count):![3,4].includes(count)))fail('VISUAL_PLY_LIST_INVALID');
    for(let n=0;n<count;n++){
      const value=read(prop.type);
      if(!uv&&(!Number.isInteger(value)||value<0||value>=vertex.count))fail('VISUAL_PLY_INDEX_INVALID');
    }
  }
  if(ascii?!tokens.next().done:cursor!==bytes.length)fail('VISUAL_PLY_BODY_INVALID');
}
