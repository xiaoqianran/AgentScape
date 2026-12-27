// Freeze the clean, rate-specific calibration before the first probe changes
// any key. A fresh instance of the same module already has its data segments
// and zero-filled scratch buffers. Store only runs which differ from that.
export function mechanismImage(module,d,rate){
  const fresh=new WebAssembly.Instance(module,{env:Math}).exports
  const before=new Uint32Array(fresh.memory.buffer),after=new Uint32Array(d.memory.buffer)
  if(before.length!==after.length)throw Error('Unexpected mechanism memory size')
  const spans=[],block=128
  let words=0
  for(let first=0;first<after.length;first+=block){
    for(let i=first;i<first+block;i++)if(before[i]!==after[i]){
      if(spans.at(-1)===first)spans[spans.length-1]+=block
      else spans.push(first,first+block)
      words+=block
      break
    }
  }
  const data=new Uint32Array(words)
  for(let i=0,offset=0;i<spans.length;i+=2){
    data.set(after.subarray(spans[i],spans[i+1]),offset)
    offset+=spans[i+1]-spans[i]
  }
  return {rate,size:after.length,spans:new Uint32Array(spans),data}
}

export function mechanismFromImage(module,image,rate){
  const d=new WebAssembly.Instance(module,{env:Math}).exports
  const target=new Uint32Array(d.memory.buffer)
  if(image.rate!==rate||image.size!==target.length)throw Error('Incompatible mechanism calibration')
  const {data,spans}=image
  for(let i=0,offset=0;i<spans.length;i+=2){
    const count=spans[i+1]-spans[i]
    target.set(data.subarray(offset,offset+count),spans[i])
    offset+=count
  }
  return outputs(d)
}

export function outputs(d){
  const L=new Float32Array(d.memory.buffer,d.output(0),1024),R=new Float32Array(d.memory.buffer,d.output(1),1024)
  return {d,L,R}
}
