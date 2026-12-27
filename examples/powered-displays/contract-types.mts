// Checked against physically packed SDK declarations, not repository imports.
import type {SemanticWorld,SemanticRegistration} from 'agentscape3d';
import {createDisplayDevice,poweredDisplayPlugin,type DisplayDeviceState,type ScreenSource,type PoweredDisplayControl} from 'agentscape3d-extras/display';
declare const world:SemanticWorld,mesh:Parameters<typeof createDisplayDevice>[0],sources:Map<string,ScreenSource>;
const registration:SemanticRegistration=world.register(mesh,{onUnregister:()=>{}});
const current:boolean=registration.isCurrent();void current;registration();
const device=createDisplayDevice(mesh,{sources,authorize:id=>id==='public'});
const state:DisplayDeviceState=device.read();void state;
const controls=new Map<string,PoweredDisplayControl>();
void world.use(poweredDisplayPlugin,{devices:[{id:'tv',mesh,sources,authorize:()=>true}],controls});
void controls.get('tv')?.setPower(true);void device.switchSource('public');
// @ts-expect-error A passive powered device never exposes workspace input.
void device.click({x:0,y:0});
