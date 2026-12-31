// Curated CC0 visual-only resources. Keep rendering bytes independent of Runtime authority.
const source=(name,author)=>Object.freeze({url:'https://polyhaven.com/a/'+name,license:'CC0-1.0',provider:'Poly Haven',author});
const resource=(url,bytes,sha256)=>Object.freeze({url,format:'glb',bytes,sha256});
const entry=(id,label,description,tags,upstream,author,url,bytes,sha256,usage)=>Object.freeze({
  id,kind:'asset',version:'1.0.0',label,description,tags:Object.freeze(tags),
  source:source(upstream,author),resource:resource(url,bytes,sha256),level:'visual',usage:Object.freeze({module:'agentscape3d-engine',function:'loadCreativeAsset',notes:usage,example:"await scene.addModel({id:'decor',asset:await loadCreativeAsset("+JSON.stringify(id)+"),level:'visual'}); // Host: baseUrl or offline readBytes option"})
});

export const creativeAssetEntries=Object.freeze([
  entry('poly-haven/rock-moss-set-01','苔石组 · Mossy rocks',
    '六种真实风化苔石网格，嵌入 1K 颜色、OpenGL 法线和粗糙度贴图。',
    ['nature','rock','stone','moss','forest','outdoor','weathered','pbr'],
    'rock_moss_set_01','Kless Gyzen','/assets/creative/rock-moss-set-01-1k.glb',
    1932784,'520eb7573bf8154eebc6439fee7debfa7c45c85c5b3b8ed3a1619146ecfa1c39',
    '通过现有 importGLB 作为 visual 资产导入；用于林地、河岸和山间布景。石组保留原始六网格布局；需要真实障碍物时由世界作者另行配备碰撞体，不自动推断。'),
  entry('poly-haven/cheesebox-01','风化木箱 · Vintage cheese crate',
    '复用既有 1K 纹理 GLB，适合旧货仓、农舍与河岸工坊。',
    ['wood','crate','storage','warehouse','vintage','weathered','pbr'],
    'CheeseBox_01','Gabriel Radić','/assets/freight/cheesebox-01-1k.glb',
    492280,'0f6f780dc125c6fbe39991da49f7a435a5a91fc5e656a3808a204ea3258dea53',
    '通过现有 importGLB 作为 visual 资产导入；也可替换已有箱体的视觉子树，但原有物理尺寸、刚体与动作必须独立保留。')
]);
