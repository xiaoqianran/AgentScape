// Isolated candidate: CPU cluster selection + original GPU exact per-instance tests.
export function makeClusterCandidate(source,clusterSize=256,metric='isotropic'){
 if(![64,128,256].includes(clusterSize)||!['axis','isotropic'].includes(metric))throw Error('INVALID_CLUSTER_SETTINGS');
 const replace=(a,b)=>{if(source.split(a).length!==2)throw Error('CLUSTER_BASELINE_CHANGED: '+a.slice(0,90));source=source.replace(a,b);};
 replace("import { safeOpaqueMesh, visibleInScene } from './HiZOcclusion.js';","import { safeOpaqueMesh, visibleInScene } from '/modules/rendering/HiZOcclusion.js';\nimport {buildStaticClusterIndex} from '/dev/experiments/world/gpu-static-cluster-index.mjs';");
 replace('    this.bounds=buildStaticInstanceBounds(source);','    this.bounds=buildStaticInstanceBounds(source);\n    const limits=renderer.backend.device.limits;\n    this.clusters=source.count>=4096&&limits.maxStorageBuffersPerShaderStage>=(source.instanceColor?8:6)?buildStaticClusterIndex(this.bounds,'+clusterSize+','+JSON.stringify(metric)+'):null;');
 replace("      this.makeCompact=hiz=>Fn(()=>{\n        const center=boxes.element(instanceIndex.mul(uint(2))).xyz;",`      const clusterSize=this.clusters?.clusterSize??256;
      let ids=null,activeCount=null;
      if(this.clusters){
        const values=new Uint32Array(n+this.clusters.groups);
        values.set(this.clusters.order);
        this.activeGroups=values.subarray(n);
        this.clusterMap=addBuffer(new THREE.StorageBufferAttribute(values,1));
        ids=storage(this.clusterMap,'uint',values.length).toReadOnly();
        activeCount=uniform(0,'uint');this.activeClusterCount=activeCount;
      }
      const compactOne=(sourceIndex,hiz)=>{
        const center=boxes.element(sourceIndex.mul(uint(2))).xyz;`);
 replace('boxes.element(instanceIndex.mul(uint(2)).add(uint(1)))','boxes.element(sourceIndex.mul(uint(2)).add(uint(1)))');
 replace('output.element(slot).assign(input.element(instanceIndex));','output.element(slot).assign(input.element(sourceIndex));');
 replace('colorOutput.element(slot).assign(colorInput.element(instanceIndex));','colorOutput.element(slot).assign(colorInput.element(sourceIndex));');
 replace("      })().compute(n,[GROUP_SIZE]).setName(hiz?'agentscape-static-hiz-compact':'agentscape-static-compact');\n      this.compact=this.makeCompact(null);",`      };
      this.makeCompact=hiz=>Fn(()=>{compactOne(instanceIndex,hiz);})().compute(n,[GROUP_SIZE]).setName(hiz?'agentscape-static-hiz-compact':'agentscape-static-compact');
      this.compact=this.makeCompact(null);
      if(ids)this.clusterCompact=Fn(()=>{
        If(instanceIndex.lessThan(activeCount.mul(uint(clusterSize))),()=>{
          const group=ids.element(uint(n).add(instanceIndex.div(uint(clusterSize))));
          const ordinal=group.mul(uint(clusterSize)).add(instanceIndex.mod(uint(clusterSize))).toVar();
          If(ordinal.lessThan(uint(n)),()=>compactOne(ids.element(ordinal),null));
        });
      })().compute(n,[GROUP_SIZE]).setName('agentscape-static-cluster-compact');`);
 replace('      for(let i=0;i<6;i++){\n        const {normal,constant}=this.frustum.planes[i];this.planes[i].set(normal.x,normal.y,normal.z,constant);\n      }','      for(let i=0;i<6;i++){\n        const {normal,constant}=this.frustum.planes[i];this.planes[i].set(normal.x,normal.y,normal.z,constant);\n      }\n      this.selectedCompact=this.hizCompact??this.compact;\n      this.clusterSelection=null;\n      if(this.clusters&&!hiz&&this.clusterEnabled!==false){\n        const selection=this.clusters.select(this.frustum,this.activeGroups);this.clusterSelection=selection;\n        if(selection.count<this.clusters.groups){\n          this.activeClusterCount.value=selection.count;\n          if(selection.count){this.clusterMap.clearUpdateRanges();this.clusterMap.addUpdateRange(this.state.count,selection.count);this.clusterMap.needsUpdate=true;}\n          this.clusterCompact.count=Math.max(1,selection.candidates);this.selectedCompact=this.clusterCompact;\n        }\n      }');
 replace('this.reset?.dispose();this.compact?.dispose();this.hizCompact?.dispose();','this.reset?.dispose();this.compact?.dispose();this.hizCompact?.dispose();this.clusterCompact?.dispose();');
 replace('[batch.reset,batch.hizCompact??batch.compact]','[batch.reset,batch.selectedCompact??batch.hizCompact??batch.compact]');
 return source;
}
