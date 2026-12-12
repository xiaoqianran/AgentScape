import { findEnvironment } from '../../../../modules/world/content/environments.js';

// Human-facing copy only; all registered builtin worlds use the same preview convention.
const presentations:Record<string,{ title:string; description:string; category:string }> = {
  'tide-harbor': { title:'水上世界 · 潮汐港', description:'沿环形栈桥走进水轮工坊和海上果市，点亮灯塔。', category:'海岛 · 步行探索' },
  'magic-cabin': { title:'魔女小屋', description:'探索两层小屋、旋转楼梯与可以互动的日常物件。', category:'室内 · 物件交互' },
  'woodland-workshop': { title:'林间工坊', description:'在开放工坊与林间庭院中放置物体、编辑空间。', category:'户外 · 自由创作' },
  'grand-urban-block': { title:'城市街区', description:'沿街道、广场与建筑群探索更大尺度的世界。', category:'城市 · 大尺度场景' }
};
export function worldPresentation(world:{ id:string; title?:string; description?:string }) {
  const entry=presentations[world.id];
  return { title:entry?.title || world.title || world.id, description:entry?.description || world.description || '', category:entry?.category || '自定义世界', preview:findEnvironment(world.id) ? '/previews/worlds/' + world.id + '.webp' : null };
}
