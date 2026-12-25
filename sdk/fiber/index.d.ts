export interface NativeSceneSourceHint {
  readonly entry:string; readonly variable:string; readonly line:number; readonly actions: readonly unknown[];
}
export interface NativeSceneCandidate {
  id:string; scene:unknown; camera:unknown; renderer:unknown; renders:number;
  source?:'fiber'; isActive?:()=>boolean;
  sourceHints?:{get(object:unknown):NativeSceneSourceHint|undefined};
}
export declare function recordFiberSource(object:unknown,source:{entry:string;variable:string;line:number}):void;
export declare function createFiberCanvas<C>(
  react:{createElement:Function; forwardRef:Function; useRef:Function; useLayoutEffect:Function},
  fiber:{Canvas:C; useThree:Function; useFrame:Function}
):C;
export declare function observeNativeRenderer(renderer:{render:Function}):()=>void;
export declare function listNativeScenes():NativeSceneCandidate[];
export declare function subscribeNativeScenes(listener:(candidate:NativeSceneCandidate)=>void):()=>void;
