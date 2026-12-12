import {it,expect} from 'vitest';
import {instrumentPageModule,pageVisualOperations} from '../../application/native-scene/WebPageSource.js';

const js="import {Mesh as Box, Scene} from 'three';\r\nconst scene=new Scene(),box=new Box();\r\nscene.add(box);";
async function patch(source){
  const bindings=[];
  const execution=await instrumentPageModule(source,'scene.js',0,bindings);
  expect(execution).toContain('__agentScapeBind?.(box,0)');
  const project={entry:'index.html',source:'<script type="module" src="scene.js"></script>',files:{'scene.js':source}};
  const ops=pageVisualOperations(project,{overrides:{page_box:{position:[1,2,3],visible:false}}},
    new Map([['page_box',bindings[0]]]));
  expect(project.files['scene.js']).toBe(source);
  return ops;
}

it('updates the original module once without writing instrumentation into the file',async()=>{
  const [edit]=await patch(js);
  expect(edit.path).toBe('scene.js');
  expect(edit.content).toBe(js+'\r\n/* AgentScape box */;box.position.fromArray([1,2,3]);box.visible=false;\r\n');
  expect(await patch(edit.content)).toEqual([]);
  await expect(patch(edit.content.replace('box.visible=false','myCustomLogic()'))).rejects.toThrow('CONFLICT');
});

it('round trips independent material, light and active camera patches',async()=>{
  const script=`import * as T from 'three';
const camera=new T.PerspectiveCamera();
const light=new T.PointLight();
const material=new T.Mesh();
scene.add(light);
scene.add(material);
camera.position.z=5;
renderer.render(scene,camera);`;
  async function write(text){
    const bindings=[];
    await instrumentPageModule(text,'app.js',0,bindings);
    const map=new Map(bindings.map(b=>[b.variable,b]));
    return pageVisualOperations({entry:'index.html',files:{'app.js':text}},{overrides:{
      material:{materialColor:'#112233',roughness:0.3,metalness:0.7,opacity:0.4},
      light:{intensity:8,lightColor:'#ff0000'},camera:{fov:70,zoom:2}
    }},map);
  }
  const [edit]=await write(script);
  expect(edit.content).toContain('material.material=material.material.clone()');
  expect(edit.content).toContain('light.color.set("#ff0000")');
  expect(edit.content).toContain('camera.updateProjectionMatrix()');
  expect(await write(edit.content)).toEqual([]);
});

it('skips dynamic declarations and ambiguous attachments',async()=>{
  const bindings=[];
  const code=js+'scene.add(box);function spawn(){const toy=new Box();scene.add(toy);}';
  expect(await instrumentPageModule(code,'main.js',0,bindings)).toBe(code);
  expect(bindings).toEqual([]);
  expect(()=>pageVisualOperations({},{overrides:{page_box:{visible:false}}},new Map())).toThrow('编辑覆盖');
});
