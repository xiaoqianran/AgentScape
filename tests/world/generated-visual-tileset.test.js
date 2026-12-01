import * as THREE from 'three';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {normalizeVisualTileset} from '../../modules/world/generated/VisualTileset.js';
import {selectTileCut} from '../../modules/world/generated/VisualTileCut.js';
import {loadGeneratedWorld} from '../../modules/world/generated/GeneratedWorldLoader.js';

const data=Uint8Array.from(await readFile(new URL('../fixtures/meshopt-triangle.glb',import.meta.url)));
const hash=createHash('sha256').update(data).digest('hex');
const enc=value=>new TextEncoder().encode(JSON.stringify(value));
const box=(x=0,size=12)=>({box:[x,0,0,size,0,0,0,size,0,0,0,2]});
const translation=x=>new THREE.Matrix4().makeTranslation(x,0,0).toArray();
const content=uri=>({uri,extras:{bytes:data.length,sha256:hash}});
function fixture(){
  return {asset:{version:'1.1'},geometricError:8,root:{refine:'REPLACE',boundingVolume:box(),geometricError:8,
    content:content('root.glb'),children:[
      {boundingVolume:box(0,5),geometricError:0,transform:translation(-3),content:content('west.glb')},
      {boundingVolume:box(0,5),geometricError:0,transform:translation(3),content:content('east.glb')}
    ]}};
}
const normalize=doc=>normalizeVisualTileset(doc,{baseUrl:'https://example.invalid/world/tileset.json',requireIntegrity:true});
function cameraAt(z){
  const camera=new THREE.PerspectiveCamera(60,1,.1,1000);camera.position.set(0,4,z);camera.lookAt(0,0,0);camera.updateMatrixWorld();return camera;
}

describe('explicit local 3D Tiles',()=>{
  it('normalizes inherited column-major transforms, z-up bounds and glTF y-up coordinates',()=>{
    const doc=fixture();doc.root.transform=new THREE.Matrix4().makeScale(2,2,2).setPosition(10,20,30).toArray();
    const normalized=normalize(doc),west=normalized.tiles[1];
    expect(west.source.url).toBe('https://example.invalid/world/west.glb');
    const m=new THREE.Matrix4().fromArray(west.matrix);
    expect(new THREE.Vector3(0,0,0).applyMatrix4(m).distanceTo(new THREE.Vector3(4,30,-20))).toBeLessThan(1e-9);
    expect(new THREE.Vector3(0,1,0).applyMatrix4(m).distanceTo(new THREE.Vector3(4,32,-20))).toBeLessThan(1e-9);
    expect(normalized.hierarchy.error).toBe(16);
    expect(west.bounds.min[0]).toBe(-6);expect(west.bounds.max[0]).toBe(14);
    expect(normalized.hierarchy.children.map(c=>c.id)).toEqual(['tile.0','tile.1']);
  });
  it.each([
    [d=>{d.asset.version='1.0';},'TILESET_PROFILE_UNSUPPORTED'],
    [d=>{d.root.refine='ADD';},'TILESET_REFINEMENT_UNSUPPORTED'],
    [d=>{d.root.boundingVolume={region:[0,0,1,1,0,10]};},'TILESET_BOUNDING_VOLUME_UNSUPPORTED'],
    [d=>{d.root.content.uri='https://example.invalid/subtree.json';},'TILESET_CONTENT_UNSUPPORTED'],
    [d=>{d.root.content.uri='file:///secret.glb';},'TILESET_CONTENT_UNSUPPORTED'],
    [d=>{d.root.implicitTiling={};},'TILESET_HIERARCHY_INVALID'],
    [d=>{d.root.transform=translation(6378137);},'TILESET_LOCAL_COORDINATES_REQUIRED'],
    [d=>{d.root.children.push(d.root);},'TILESET_HIERARCHY_INVALID'],
  ])('rejects unsupported or unbounded profile rather than silently misrendering', (mutate,code)=>{
    const doc=fixture();mutate(doc);expect(()=>normalize(doc)).toThrow(code);
  });
  it('selects complete sibling cuts by projected error and never exceeds the budget',()=>{
    const {tiles,hierarchy}=normalize(fixture()),byId=new Map(tiles.map(t=>[t.id,t]));
    const link=n=>({...n,box:new THREE.Box3(new THREE.Vector3(...byId.get(n.id).bounds.min),new THREE.Vector3(...byId.get(n.id).bounds.max)),children:n.children.map(link)});
    const tree=link(hierarchy),close=cameraAt(15),far=cameraAt(400);
    const options={targetError:16,viewportHeight:540,maxTiles:2};
    expect(selectTileCut(tree,{...options,camera:far,position:far.position}).map(n=>n.id)).toEqual(['tile']);
    expect(selectTileCut(tree,{...options,camera:close,position:close.position}).map(n=>n.id)).toEqual(['tile.0','tile.1']);
    expect(selectTileCut(tree,{...options,maxTiles:1,camera:close,position:close.position}).map(n=>n.id)).toEqual(['tile']);
  });
  it('preserves the published parent until every child first draw, coarsens atomically and keeps physics unchanged',async()=>{
    const doc=fixture(),json=enc(doc),requests=[];
    let failEast=false;
    const server=createServer((req,res)=>{
      requests.push(req.url);
      if(req.url==='/tileset.json'){res.end(json);return;}
      if(failEast&&req.url==='/east.glb'){res.writeHead(503);res.end();return;}
      res.end(data);
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const origin='http://127.0.0.1:'+server.address().port;
    let world,stream;
    try{
      world=await loadGeneratedWorld({mesh:{data,format:'glb'},visualTileset:{source:{url:origin+'/tileset.json',bytes:json.length,sha256:createHash('sha256').update(json).digest('hex')},
        replaceBaseVisual:true,targetScreenSpaceError:16,requireIntegrity:true,contentCache:false,maxInputBytes:16384,maxChunkBytes:2048,maxResidentBytes:8192,maxTiles:2,maxFirstDrawsPerFrame:1}});
      const colliders=structuredClone(world.colliders),scene=new THREE.Scene(),renderer={getDrawingBufferSize:v=>v.set(540,540)},errors=vi.fn();
      stream=world.createVisualChunks(scene,errors,{renderer});
      const group=scene.children[0],far=cameraAt(400),near=cameraAt(15);
      const update=c=>stream.update(c.position,{camera:c});
      const drain=()=>vi.waitFor(()=>expect(stream.status().pending).toBe(0));
      const colorVisible=()=>group.children.filter(m=>m.visible&&m.material.colorWrite).map(m=>m.name);
      expect(requests).toEqual(['/tileset.json']);
      expect(world.floor.material.visible).toBe(true);
      update(far);await drain();update(far);
      let parent=group.getObjectByName('tile');
      expect(parent.visible).toBe(true);expect(parent.material.colorWrite).toBe(false);
      parent.onAfterRender(renderer);update(far);
      expect(colorVisible()).toEqual(['tile']);
      expect(stream.status().hierarchy.active).toEqual(['tile']);
      expect(world.floor.visible).toBe(true);expect(world.floor.material.visible).toBe(false);
      failEast=true;update(near);await drain();update(near);
      expect(stream.status().failed).toEqual(['tile.1']);expect(colorVisible()).toEqual(['tile']);
      const west=group.getObjectByName('tile.0');
      expect(west.material.colorWrite).toBe(false);west.onAfterRender(renderer);update(near);
      expect(colorVisible()).toEqual(['tile']);
      expect(parent.parent).toBe(group);
      // Leave the failed candidate cut to permit a bounded retry.
      update(far);expect(group.children).toEqual([parent]);
      failEast=false;update(near);await drain();
      for(let i=0;i<2;i++){
        const state=update(near);expect(state.presentation.lastFrame.admitted).toBe(1);
        expect(colorVisible()).toEqual(['tile']);
        group.children.find(m=>m.visible&&!m.material.colorWrite).onAfterRender(renderer);
      }
      update(near);
      expect(colorVisible().sort()).toEqual(['tile.0','tile.1']);
      expect(parent.parent).toBe(null);
      expect(stream.status().hierarchy.active).toEqual(['tile.0','tile.1']);
      expect(world.colliders).toEqual(colliders);
      const replacement=group.getObjectByName('tile.0');
      expect(replacement.matrix.elements[12]).toBe(-3);
      update(far);await drain();update(far);
      parent=group.getObjectByName('tile');expect(colorVisible().sort()).toEqual(['tile.0','tile.1']);
      parent.onAfterRender(renderer);update(far);expect(colorVisible()).toEqual(['tile']);
      stream.dispose();expect(stream.status()).toMatchObject({resident:0,pending:0,reservedBytes:0});
      expect(world.floor.material.visible).toBe(true);
      expect(errors).toHaveBeenCalledTimes(1);
    }finally{stream?.dispose();world?.dispose();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
  },15000);
});
