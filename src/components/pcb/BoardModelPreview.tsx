import { useEffect, useState } from 'react';
import { Mesh, type Group } from 'three';
import { disposeObject3D, parseModelFromBytes } from '../../utils/modelLoader';
import { ModelPreview } from '../ModelPreview';

const zero = { x: 0, y: 0, z: 0 };
const transforms = {
  glb: { rotation: zero, scale: 1000, offset: zero },
  stl: { rotation: { ...zero, x: -90 }, scale: 1, offset: zero },
};

function release(object: Group) {
  object.traverse((mesh) => {
    if (mesh instanceof Mesh && mesh.material.map) {
      mesh.material.map.image?.close?.();
      mesh.material.map.dispose();
    }
  });
  disposeObject3D(object);
}

/** Show the bytes that will actually be saved. Very large models can still
 * be exported without decoding a second copy on the UI thread. */
export function BoardModelPreview({ bytes, format }: { bytes: Uint8Array; format: 'glb' | 'stl' }) {
  const [object, setObject] = useState<Group>();
  const [failed, setFailed] = useState(false);
  const [back, setBack] = useState(false);
  const large = bytes.byteLength > 4 * 1024 * 1024;
  useEffect(() => {
    if (large) return;
    let closed = false;
    let scene: Group | undefined;
    void parseModelFromBytes(format, bytes).then(({ object }) => {
      if (closed) return release(object);
      scene = object;
      setObject(object);
    }, () => { if (!closed) setFailed(true); });
    return () => {
      closed = true;
      if (scene) release(scene);
    };
  }, [bytes, format, large]);

  if (large || failed) return <p>{large ? 'Large model ready to export.' : '3D preview unavailable.'}</p>;
  return <div className="model-stage-wrapper board-model" role="group" aria-label={`${format.toUpperCase()} preview`}>
    {object ? <>
      <ModelPreview object={object} transform={transforms[format]} pins={[]} pose={[]} boardFace={back ? 'back' : 'front'} />
      <button className="btn small secondary board-turn" onClick={() => setBack(!back)}>{back ? 'View front' : 'View back'}</button>
    </> : <span role="status">Loading preview…</span>}
  </div>;
}
