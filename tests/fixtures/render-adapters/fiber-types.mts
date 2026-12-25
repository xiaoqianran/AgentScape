import {listNativeScenes, subscribeNativeScenes, type NativeSceneSourceHint} from 'agentscape3d-fiber';

const unsubscribe = subscribeNativeScenes(candidate => {
  const active: boolean | undefined = candidate.isActive?.();
  const hint: NativeSceneSourceHint | undefined = candidate.sourceHints?.get(candidate.scene);
  if (hint) {
    const line: number = hint.line;
    const variable: string = hint.variable;
    void [line, variable];
  }
  void active;
});
void listNativeScenes();
unsubscribe();
