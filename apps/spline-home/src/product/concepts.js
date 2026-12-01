// Original editorial world concepts, not runnable worlds or third-party art.
export const CONCEPTS=Object.freeze([
  {id:'cosmic-solitude',number:'01',title:'宇宙孤独',english:'The Quiet Universe',category:'宇宙',art:'cosmos',
    summary:'在一颗缓慢熄灭的恒星面前，最后一位旅行者等待日出。',
    story:'遥远的行星环穿过天空，孤岛只容得下一位旅人。没有任务提示，没有胜利条件，只有被时间改变的光与寂静。',
    interaction:'探索失重岛屿，记录恒星的变化，沿光轨寻找来自另一个世界的信号。',
    implementation:'程序化星环、体积光、浮岛地形、连续天体时间轴与空间音景。'},
  {id:'living-forest',number:'02',title:'森林深处的文明',english:'The Living Forest',category:'自然',art:'forest',
    summary:'树木有记忆，村落随季节生长，居民与森林共同生活。',
    story:'一片树林在数百年间缓慢长成了城市。枝叶间悬挂着桥梁，流水驱动着作坊，所有居住者都依赖这片森林。',
    interaction:'观察季节迁移，修复水路，与居民交换资源，改变森林的演化。',
    implementation:'实例化植被、导航网络、环境状态机与资源循环。'},
  {id:'witch-garden',number:'03',title:'魔女的秘密花园',english:'The Alchemist’s Garden',category:'奇幻',art:'garden',
    summary:'每株植物都遵循不同的时间，炼金术改变花园的生命规律。',
    story:'一座被薄雾包围的温室，药草在月光下发生微妙变化。魔女用观察而不是战斗理解魔法。',
    interaction:'栽种植物、组合配方、调整光照并观察自然反应。',
    implementation:'生长状态机、昼夜循环、可组合对象动作及可保存的实验记录。'},
  {id:'city-awake',number:'04',title:'永不沉睡的城市',english:'The City Awake',category:'文明',art:'city',
    summary:'不同的人沿着独立的生活轨迹移动，一起构成城市的节奏。',
    story:'黎明时铺面打开，车流逐渐密集，夜色中楼宇像一片星群。城市的故事藏在日常行动中。',
    interaction:'跟踪居民日程、设计公共空间、改变路网并观察人流。',
    implementation:'分块场景、实例化建筑、NPC 日程与动态导航。'},
  {id:'last-portal',number:'05',title:'世界尽头的门',english:'Beyond the Threshold',category:'奇幻',art:'portal',
    summary:'每一道门连接一个拥有不同物理规律的空间。',
    story:'古老遗迹中悬浮着不稳定的门。门后的岛屿拥有自己的重力方向和时间流速。',
    interaction:'寻找门的激活条件、穿越空间并解决跨世界的环境谜题。',
    implementation:'原生 Three.js 场景、独立世界状态、传送过渡与可验证动作。'}
]);
export const CONCEPT_CATEGORIES=['全部',...new Set(CONCEPTS.map(c=>c.category))];
