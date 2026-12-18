import * as THREE from 'three';

// Reuse the actual articulated pieces. Keep their original joints to reassemble
// on restart. Landing spots leave the central walkway and exit gate clear.
export function createWreck(root, shell, eye, rings, calm) {
  const targets=[[4.1,4.45],[-4.15,4.4],[-8.8,1.5],[-5,-7.9],[4.8,-8.6],[9,-1],
    [2.5,6.35],[-7.7,-2.5],[7.7,1.7]];
  const parts=[...shell,eye,...rings].map((node,i)=>{
    const plate=i<shell.length;
    const pivot=new THREE.Vector3(plate?1.63:0,0,node===eye?1.66:0);
    const flat=new THREE.Quaternion().setFromEuler(new THREE.Euler(
      plate?0:-Math.PI/2,i*2.37,plate?Math.PI/2:0,'YXZ'));
    // Find the support point in the final pose once, including the back
    // of each curved panel. Exclude the eye's transparent flare.
    const up=new THREE.Vector3(0,1,0).applyQuaternion(flat.clone().invert());
    const point=new THREE.Vector3();
    let height=0;
    node.traverse(child=>{
      if(!child.isMesh || child.material.transparent)return;
      const positions=child.geometry.attributes.position;
      for(let j=0;j<positions.count;j++){
        point.fromBufferAttribute(positions,j).sub(pivot);
        height=Math.max(height,-point.dot(up));
      }
    });
    return {node,pivot,flat,parent:node.parent,original:new THREE.Matrix4(),
      start:new THREE.Vector3(),spin:new THREE.Quaternion(),scale:new THREE.Vector3(),
      end:new THREE.Vector3(targets[i][0],height+.01,targets[i][1]),
      flight:.84+.105*(i%5),axis:new THREE.Vector3(.43,1,i%2?1:-1).normalize()};
  });
  const tmp=new THREE.Vector3();
  let age=-1;
  function detach(){
    age=0;
    for(const p of parts){
      const {node,pivot}=p;
      node.updateMatrix();
      p.original.copy(node.matrix);
      root.attach(node);
      p.start.copy(pivot).applyMatrix4(node.matrix);
      p.spin.copy(node.quaternion);
      p.scale.copy(node.scale);
    }
  }
  function reset(){
    if(age<0)return;
    for(const p of parts){
      p.parent.add(p.node);
      p.original.decompose(p.node.position,p.node.quaternion,p.node.scale);
    }
    age=-1;
  }
  function update(dt){
    if(age<0)detach();
    if(age>2.2)return;
    age+=dt;
    for(const p of parts){
      const {node,pivot,flight}=p;
      const t=Math.min(1,age/flight), after=Math.max(0,age-flight);
      const hop=Math.min(1,after/.39), skip=Math.min(1,Math.max(0,after-.39)/.21);
      const travel=.87*t+.1*hop+.03*skip;
      node.position.lerpVectors(p.start,p.end,travel);
      node.position.y=THREE.MathUtils.lerp(p.start.y,p.end.y,t)
        +(calm?.36:1)*(9*flight*flight*t*(1-t)+1.75*hop*(1-hop)+.44*skip*(1-skip));
      node.quaternion.slerpQuaternions(p.spin,p.flat,t);
      node.rotateOnAxis(p.axis,(calm?0:Math.PI*2*t)+.34*Math.sin(Math.PI*hop));
      node.scale.copy(p.scale).lerp(tmp.setScalar(1),Math.min(1,t*3));
      node.position.sub(tmp.copy(pivot).multiply(node.scale).applyQuaternion(node.quaternion));
    }
  }
  return {reset,update};
}
