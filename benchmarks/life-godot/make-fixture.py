import json,struct,hashlib,tempfile,sys
from pathlib import Path
p=Path(sys.argv[1]) if len(sys.argv)>1 else Path(tempfile.gettempdir())/'as-godot-fixture-20261225';p.mkdir(exist_ok=True,parents=True)
buf=struct.pack('<9f',-1,0,0,1,0,0,0,1,0)
data={'asset':{'version':'2.0'},'scene':0,'scenes':[{'nodes':[0]}],'nodes':[{'mesh':0}],'meshes':[{'primitives':[{'attributes':{'POSITION':0}}]}],'buffers':[{'byteLength':len(buf)}],'bufferViews':[{'buffer':0,'byteOffset':0,'byteLength':len(buf),'target':34962}],'accessors':[{'bufferView':0,'componentType':5126,'count':3,'type':'VEC3','min':[-1,0,0],'max':[1,1,0]}]}
j=json.dumps(data,separators=(',',':')).encode();j+=b' '*(-len(j)%4)
glb=struct.pack('<4sII',b'glTF',2,12+8+len(j)+8+len(buf))+struct.pack('<I4s',len(j),b'JSON')+j+struct.pack('<I4s',len(buf),b'BIN\0')+buf
(p/'scene.glb').write_bytes(glb)
manifest={'version':1,'coordinateSystem':'gltf-rh-y-up-meters','scene':{'glb':'scene.glb','sha256':hashlib.sha256(glb).hexdigest()},'render':{'width':1280,'height':720,'vsync':False,'targetFps':0,'mode':'unlit'},'camera':{'fovY':60,'near':0.05,'far':100,'durationSec':10,'keyframes':[{'t':0,'position':[0,1,5],'target':[0,0,0]},{'t':10,'position':[1,1,4],'target':[0,0,0]}]},'benchmark':{'warmupSec':5,'measureSec':10}}
(p/'scene.json').write_text(json.dumps(manifest));print(str(p/'scene.json'))
