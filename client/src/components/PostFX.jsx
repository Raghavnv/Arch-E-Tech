import { EffectComposer, N8AO, Bloom, SMAA, ToneMapping, Vignette } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';

/*
 * The finishing passes every 3D view of the house shares, so the studio's 3D view and the immersive
 * street view look like the same photograph:
 *   ambient occlusion  soft shadow where surfaces meet: furniture sits on the floor, corners darken
 *   bloom              lamps, lit windows and the sun on glass glow a little, only the brightest parts
 *   tone mapping       Khronos PBR Neutral: paint, timber and fabric keep the colours the owner chose
 *                      (filmic curves shift a sage wall towards yellow), with soft highlights
 *   SMAA               clean edges on the thin lines of frames, railings and skirting
 * quality: 'high' (full-size AO, vignette), 'balanced' (half-size AO). 'fast' draws none of it.
 */
export default function PostFX({ quality = 'high', exterior = false, night = false }) {
  if (quality === 'fast') return null;
  const high = quality === 'high';
  return (
    <EffectComposer multisampling={0} enableNormalPass={false}>
      <N8AO aoRadius={exterior ? 1.2 : 0.6} distanceFalloff={exterior ? 1 : 0.5}
        intensity={high ? (exterior ? 2.0 : 2.4) : 1.8} halfRes={!high}
        quality={high ? 'medium' : 'performance'} color="#1a140f" />
      <Bloom intensity={night ? 0.55 : 0.2} luminanceThreshold={night ? 0.6 : 0.9} luminanceSmoothing={0.2} mipmapBlur />
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      <SMAA />
      {high && <Vignette offset={0.35} darkness={exterior ? 0.28 : 0.35} />}
    </EffectComposer>
  );
}
