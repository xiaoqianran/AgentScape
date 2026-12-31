/** Pure metadata: importing this catalogue adds no Three.js or runtime dependency. */
export const creativeGeneratorEntries = [{
  id: 'three-live.archway',
  kind: 'generator',
  version: '2.0.1-adapted.1',
  label: 'Parametric masonry archway',
  description: 'Generate a true open masonry portal, optionally ornamented with imposts and keystone. Visual GLB only; no collider or structural certificate.',
  tags: ['architecture', 'arch', 'masonry', 'procedural', 'roman', '门洞', '拱门', '建筑'],
  source: {
    url: 'https://github.com/google/three-live/blob/ca01ccb70c4928ca0947e303138f466b6c992e59/three-live/src/kits/architecture.ts',
    license: 'Apache-2.0'
  },
  parameters: {
    type: 'object', additionalProperties: false,
    properties: {
      profile: { type: 'string', enum: ['semicircular', 'segmental'], default: 'semicircular' },
      span: { type: 'number', minimum: 0.4, maximum: 12, default: 1.8, description: 'Clear opening width in metres' },
      height: { type: 'number', minimum: 0.6, maximum: 12, default: 2.6, description: 'Clear opening crown height in metres' },
      pierWidth: { type: 'number', minimum: 0.1, maximum: 2, default: 0.45 },
      crownHeight: { type: 'number', minimum: 0.1, maximum: 2, default: 0.45 },
      depth: { type: 'number', minimum: 0.08, maximum: 3, default: 0.4 },
      keystone: { type: 'boolean', default: true },
      impost: { type: 'boolean', default: true },
      color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', default: '#b7a58c' }
    }
  },
  usage: {
    module:'agentscape3d-engine',
    function:'buildCreativeAsset',
    result:'GLBInput for scene.addModel; visual only, exact bytes are preserved in the project bundle',
    example:"import {buildCreativeAsset} from 'agentscape3d-engine'; await scene.addModel({id:'archway',asset:await buildCreativeAsset('three-live.archway',{span:2.4,height:3.4}),level:'visual'});"
  }
}];
