import React from 'react';
import {createRoot} from 'react-dom/client';
import {Canvas} from '@react-three/fiber';
import {listNativeScenes} from 'agentscape3d-fiber';
function Cup(){return <mesh name="cup"><boxGeometry/><meshBasicMaterial color="orange"/></mesh>}
const root=createRoot(document.getElementById('root'));
window.candidates=listNativeScenes;window.unmount=()=>root.unmount();
root.render(<Canvas><Cup/></Canvas>);
