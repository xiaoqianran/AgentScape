import { expect, it } from 'vitest';
import { createSuzhouGardenEnvironment } from '../../modules/world/content/suzhouGarden/index.js';

it('keeps bridge geometry, deck navigation and saved construction state consistent during comparison',()=>{
  const environment=createSuzhouGardenEnvironment();
  const bridge=environment.root.getObjectByName('九曲桥');
  const navigationCount=environment.navigationRoot.children.length;
  try {
    expect(bridge.visible).toBe(false);
    environment.gardenBridge.build();
    environment.gardenBridge.build();
    expect(bridge.children.length).toBeGreaterThan(0);
    expect(environment.navigationRoot.children.length).toBe(navigationCount+1);
    environment.gardenBridge.compare(true);
    expect(bridge.visible).toBe(false);
    const saved=environment.snapshot();
    expect(saved.bridgeBuilt).toBe(true);
    expect(environment.navigationRoot.children.length).toBe(navigationCount+1);
    environment.gardenBridge.compare(false);
    expect(bridge.visible).toBe(true);
    environment.restore({...saved,bridgeBuilt:false});
    expect(environment.navigationRoot.children.length).toBe(navigationCount);
    environment.restore(saved);
    expect(bridge.visible).toBe(true);
  }finally{environment.dispose();}
}, 30_000);
