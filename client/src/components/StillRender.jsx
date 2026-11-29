import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { WebGLPathTracer } from 'three-gpu-pathtracer';

/*
 * A high-quality still of the current view: the scene path traced on the graphics card, light
 * bouncing round the rooms the way it really does (soft shadows, colour bleeding off walls, glossy
 * floors reflecting the windows). It takes a few hundred passes, 10 to 30 seconds on a typical
 * laptop, each pass refining the last; then the picture is handed back as a PNG. `finishNow`
 * takes the picture as it stands.
 *
 * While it runs it owns the canvas (it renders at a higher useFrame priority than the scene's own
 * render), so the effects pass and the moving camera have to be off.
 */
export default function StillRender({ samples = 160, finishNow = false, onProgress, onDone, onFail }) {
  const { gl, scene, camera } = useThree();
  const tracer = useRef(null);
  const done = useRef(false);

  useEffect(() => {
    let pt;
    // indoors the only light is what comes through the windows: expose for the rooms, like a camera would
    const exposure = gl.toneMappingExposure;
    gl.toneMappingExposure = 1.7;
    try {
      pt = new WebGLPathTracer(gl);
      pt.tiles.set(1, 1);                 // a whole pass per frame: fastest to a clean picture
      pt.renderDelay = 0;
      pt.minSamples = 1;
      pt.fadeDuration = 0;
      pt.filterGlossyFactor = 0.5;          // fewer fireflies off shiny floors
      pt.bounces = 6;
      pt.setScene(scene, camera);
      tracer.current = pt;
    } catch (e) {
      onFail?.(e);
    }
    return () => { tracer.current = null; gl.toneMappingExposure = exposure; try { pt?.dispose(); } catch { /* already gone */ } };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame(() => {
    const pt = tracer.current;
    if (!pt || done.current) return;
    try {
      pt.renderSample();
    } catch (e) {
      done.current = true;
      onFail?.(e);
      return;
    }
    onProgress?.(Math.min(1, pt.samples / samples));
    if (pt.samples >= samples || (finishNow && pt.samples >= 1)) {
      done.current = true;
      // read the canvas in the same frame it was drawn, before the browser clears it
      // lifted a little, as a photographer would, since rooms lit only through windows come out dim
      const src = gl.domElement;
      const out = document.createElement('canvas');
      out.width = src.width; out.height = src.height;
      const g = out.getContext('2d');
      g.filter = 'brightness(1.3) contrast(1.06) saturate(1.05)';
      g.drawImage(src, 0, 0);
      onDone?.(out.toDataURL('image/png'));
    }
  }, 2);

  return null;
}
