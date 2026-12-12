import React from 'react';
import {Canvas} from '@react-three/fiber';

function CoffeeCup({moved}){
  return <mesh position={[moved?1:0,.25,0]}>
    <boxGeometry args={[.4,.5,.4]}/>
    <meshBasicMaterial color="#35c2a9"/>
  </mesh>;
}

export function World({label, moved=false}){
  return <Canvas frameloop="demand" camera={{position:[0,1,4]}}>
    <group name="Office" position={[0,.8,0]}>
      <mesh name="Desk" position={[0,-.1,0]}>
        <boxGeometry args={[3,.2,1.5]}/>
        <meshBasicMaterial color="#936043"/>
      </mesh>
      {label==='CoffeeCup'?<CoffeeCup moved={moved}/>:<mesh name={label} position={[0,.25,0]}>
        <boxGeometry args={[.4,.5,.4]}/>
        <meshBasicMaterial color="#35c2a9"/>
      </mesh>}
    </group>
  </Canvas>;
}
