import { it, expect } from 'vitest';
import path from 'node:path';
import { nativeScenePlugin } from '../../dev/nativeScenePlugin.js';
import {parse} from '@babel/parser';

it('links JSX and TSX direct roots, preserving user callbacks, children and spread props',async()=>{
  const root=path.resolve('examples/native-fiber/src');
  const plugin=nativeScenePlugin({projectRoots:[root],fiber:true,sourceHints:true,discoveryModule:'agentscape3d-engine'});
  const file=path.join(root,'Furniture.tsx');
  const input=`'use client';
export function Piano(){return <group><mesh/></group>}
export const Table=({x}:{x:number})=><mesh position-x={x}/>;
function Door(){return <mesh onUpdate={update}/>}
function Book(){return <mesh {...data}/>}`;
  const {code}=await plugin.transform(input,file);
  expect(code).toContain('<group onUpdate={__asFiberUpdate0}><mesh/></group>');
  expect(code).toContain('"entry":"Furniture.tsx","variable":"Table","line":3');
  expect(code).toContain('<mesh onUpdate={update}/>');
  expect(code).toContain('<mesh {...data}/>');
  expect(parse(code,{sourceType:'module',plugins:['typescript','jsx']}).program.directives).toHaveLength(1);
  expect(await plugin.transform(input,file,{ssr:true})).toBeNull();
  expect(await plugin.transform(input,path.resolve('other/World.jsx'))).toBeNull();
  expect(await nativeScenePlugin({projectRoots:[root],fiber:true}).transform(input,file)).toBeNull();
});

it('only wraps userland Fiber imports and preserves the framework and server entry',()=>{
  const root=path.resolve('examples/native-scene/project');
  const importer=path.join(root,'src/App.jsx'),fiber='@react-three/fiber';
  expect(nativeScenePlugin({projectRoots:[root]}).resolveId(fiber,importer)).toBeNull();
  const plugin=nativeScenePlugin({projectRoots:[root],fiber:true,discoveryModule:'agentscape3d-engine'});
  const id=plugin.resolveId(fiber,importer);
  expect(plugin.load(id)).toContain('agentscape3d-engine');
  expect(plugin.resolveId(fiber,id)).toBeNull();
  expect(plugin.resolveId(fiber,importer,{ssr:true})).toBeNull();
  expect(plugin.resolveId(fiber,path.join(root,'node_modules/other/index.js'))).toBeNull();
  expect(plugin.resolveId('three',path.join(root,'node_modules/@react-three/fiber/index.js'))).toBeNull();
  expect(plugin.resolveId(fiber,root+'-other/App.jsx')).toBeNull();
});

it('adapts only opted-in native project imports, not Runtime, addons or sibling directories', () => {
  const root = path.resolve('examples/native-scene/project');
  const plugin = nativeScenePlugin({ projectRoots: [root] });
  const resolved = plugin.resolveId('three', path.join(root, 'nested', 'main.js'));
  expect(resolved.replaceAll('\\', '/')).toMatch(/application\/native-scene\/NativeThreeModule\.js$/);
  expect(plugin.resolveId('three', path.resolve('application/native-scene/NativeThreeModule.js'))).toBe(null);
  expect(plugin.resolveId('three', root + '-other/main.js')).toBe(null);
  expect(plugin.resolveId('three/addons/controls/OrbitControls.js', path.join(root, 'main.js'))).toBe(null);
});
