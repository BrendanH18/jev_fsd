// Reflections on a wet road. When it rains, the scene is rendered a second time, at half
// or quarter resolution, from a camera mirrored below the road surface; the road and its markings then show
// that image, smeared along the view direction the way a wet road stretches lights into streaks,
// and sharp in puddles. Weighted by the Fresnel term, so the road mirrors most at grazing angles.
//
// Ground layers face up, so the mirrored camera (below the ground, looking up) never sees them.
// They live on MIRROR_SKIP_LAYER, which the main camera renders and the mirror does not, so the
// reflection pass no longer submits a draw for every road, sidewalk and marking chunk in view.
// The mirror also leaves out whatever lies beyond the fog's reach (cullBeyond).

import * as THREE from "three";
import { lighting } from "./atmosphere.js";
import { macroTexture } from "./textures.js";

export const reflection = {
  texture: { value: null },
  matrix: { value: new THREE.Matrix4() },
  strength: { value: 0 },
  rain: { value: 0 }, // 0 to 1: raindrop rings on standing water
};

// Layer 0 holds everything both cameras draw. Objects only on this layer are drawn by the main
// camera (which enables it) and skipped by the wet-road mirror.
export const MIRROR_SKIP_LAYER = 1;

// Keep an object (and its children) out of the wet-road reflection; the main view still draws it.
export function skipInMirror(object) {
  object.traverse((child) => child.layers.set(MIRROR_SKIP_LAYER));
  return object;
}

// The fog leaves less than 2% of a surface's color this far away (FogExp2: exp(-(d z)^2) = 0.02),
// so the mirror pass can leave out whatever lies beyond. Never nearer than 60 m: the reflection's own Fresnel keeps
// mid-distance lamps and signals visible on the road.
export function mirrorFar(fogDensity, cameraFar) {
  const far = Number.isFinite(cameraFar) && cameraFar > 0 ? cameraFar : 6000;
  if (!(fogDensity > 0)) return far;
  return Math.min(far, Math.max(60, 1.98 / fogDensity));
}

export class GroundReflection {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    // mipmapped, so the wet-road smear can read pre-blurred levels (see wetReflective)
    this.rt = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    this.mirror = new THREE.PerspectiveCamera();
    this.mirror.layers.set(0); // not MIRROR_SKIP_LAYER
    this.enabled = true;
    this.disposed = false;
    this.resolutionScale = 0.25;
    this._textureMatrix = new THREE.Matrix4();
    this._v = new THREE.Vector3();
    this._position = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._clipPlane = new THREE.Plane();
    this._clip = new THREE.Vector4();
    this._q = new THREE.Vector4();
    this._sphere = new THREE.Sphere();
    this._culled = [];
    this.cullDistance = Infinity;
  }

  // Multisample the mirror pass to match the main scene target. Leaf cut-outs use alpha to coverage
  // whenever the main target is multisampled, and on a single-sample target their partly transparent
  // edge texels would be drawn opaque. Three resolves the samples before building the mip chain.
  setSamples(samples) {
    if (this.disposed || this.rt.samples === samples) return;
    this.clearSampler();
    this.rt.samples = samples;
    this.rt.dispose(); // reallocated with the new sample count on next use
  }

  setSize(w, h) {
    if (this.disposed || !Number.isFinite(w) || !Number.isFinite(h)) return;
    const width = Math.max(2, Math.ceil(w * this.resolutionScale));
    const height = Math.max(2, Math.ceil(h * this.resolutionScale));
    if (width === this.rt.width && height === this.rt.height) return;
    this.clearSampler();
    this.rt.setSize(width, height);
  }

  render() {
    if (this.disposed) return false;
    const strength = this.enabled ? lighting.wet.value : 0;
    reflection.strength.value = 0;
    if (!(strength > 0)) return false;
    const cam = this.camera,
      m = this.mirror;
    cam.updateWorldMatrix(true, false); // include a moved parent (a chase rig) before reading the position
    // mirror the camera's position, view target, and up vector in the plane y = 0
    const pos = this._position.setFromMatrixPosition(cam.matrixWorld);
    if (!(pos.y > 0.001)) return false;
    const dir = cam.getWorldDirection(this._v);
    const target = this._target.copy(pos).add(dir);
    const up = this._up.setFromMatrixColumn(cam.matrixWorld, 1).normalize();
    pos.y = -pos.y;
    target.y = -target.y;
    up.y = -up.y;
    m.position.copy(pos);
    m.up.copy(up);
    m.lookAt(target);
    m.fov = cam.fov;
    m.aspect = cam.aspect;
    m.near = cam.near;
    m.far = cam.far;
    m.projectionMatrix.copy(cam.projectionMatrix);
    m.updateMatrixWorld();
    this._textureMatrix
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(m.projectionMatrix)
      .multiply(m.matrixWorldInverse);
    // Clip away geometry below the reflecting road, including the underside of curbs and light
    // pools. Use the same oblique near-plane construction as Three.js's Reflector.
    this._clipPlane.normal.set(0, 1, 0);
    this._clipPlane.constant = 0;
    this._clipPlane.applyMatrix4(m.matrixWorldInverse);
    const plane = this._clipPlane,
      clip = this._clip,
      q = this._q,
      projection = m.projectionMatrix.elements;
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    q.set(
      (Math.sign(clip.x) + projection[8]) / projection[0],
      (Math.sign(clip.y) + projection[9]) / projection[5],
      -1,
      (1 + projection[10]) / projection[14],
    );
    const denominator = clip.dot(q);
    if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-8) return false;
    clip.multiplyScalar(2 / denominator);
    projection[2] = clip.x;
    projection[6] = clip.y;
    projection[10] = clip.z + 1;
    projection[14] = clip.w;
    m.projectionMatrixInverse.copy(m.projectionMatrix).invert();
    const r = this.renderer;
    const prevTarget = r.getRenderTarget(),
      prevFace = r.getActiveCubeFace?.(),
      prevMip = r.getActiveMipmapLevel?.();
    // A zero-strength shader branch still leaves its sampler bound. WebGL rejects drawing into
    // an attached texture that is also bound as input, so unbind it for the entire mirror pass.
    reflection.texture.value = null;
    // The oblique near plane below rewrites the projection's depth row, so a nearer far plane
    // could not cull anything: hide what lies wholly beyond the fog's reach for this pass instead.
    this.cullDistance = mirrorFar(this.scene.fog?.density, cam.far);
    // Half a texel of the mirror target, as an angle: anything narrower cannot show in it.
    const texel = THREE.MathUtils.degToRad(cam.fov) / Math.max(1, this.rt.height);
    const culled = this.cullBeyond(m.position, this.cullDistance, texel * 0.5);
    try {
      r.setRenderTarget(this.rt);
      r.clear();
      r.render(this.scene, m);
    } finally {
      r.setRenderTarget(prevTarget, prevFace, prevMip);
      for (const object of culled) object.visible = true;
      culled.length = 0;
    }
    reflection.matrix.value.copy(this._textureMatrix);
    reflection.texture.value = this.rt.texture;
    reflection.strength.value = strength;
    return true;
  }

  // Meshes whose bounds lie entirely farther than `distance` from `position`, or that subtend less
  // than `minAngle` (radians of bounding radius per meter of distance: too small to cover a texel
  // of the mirror), hidden until the caller shows them again. Bounds come from last frame's world
  // matrices, which only matters for something moving at the edge. Objects that skip frustum
  // culling (the sky) stay.
  cullBeyond(position, distance, minAngle = 0) {
    const culled = this._culled;
    if (!(distance < this.camera.far) && !(minAngle > 0)) return culled;
    this.scene.traverseVisible((object) => {
      if (!object.isMesh || !object.frustumCulled || !object.layers.test(this.mirror.layers)) return;
      let sphere = object.boundingSphere;
      if (!sphere && (object.isInstancedMesh || object.isBatchedMesh)) {
        object.computeBoundingSphere();
        sphere = object.boundingSphere;
      }
      if (!sphere) {
        if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
        sphere = object.geometry.boundingSphere;
      }
      const s = this._sphere.copy(sphere).applyMatrix4(object.matrixWorld);
      if (!Number.isFinite(s.radius) || s.radius < 0) return;
      const d = s.center.distanceTo(position);
      if (d - s.radius > distance || s.radius < minAngle * (d - s.radius)) {
        object.visible = false;
        culled.push(object);
      }
    });
    return culled;
  }

  // Rain rings the puddles; fog and melting snow leave the road wet but still.
  setRain(amount) {
    reflection.rain.value = Number.isFinite(amount) ? THREE.MathUtils.clamp(amount, 0, 1) : 0;
  }

  clearSampler() {
    if (reflection.texture.value === this.rt.texture) {
      reflection.texture.value = null;
      reflection.strength.value = 0;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearSampler();
    this.rt.dispose();
  }
}

// Make a road material show the reflection when wet. `gloss` scales it (paint reflects a little
// less than asphalt, concrete much less).
export function wetReflective(material, gloss = 1) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.tReflect = reflection.texture;
    shader.uniforms.reflMatrix = reflection.matrix;
    shader.uniforms.reflStrength = reflection.strength;
    shader.uniforms.puddleMap = { value: macroTexture() };
    shader.uniforms.rainRings = reflection.rain;
    shader.uniforms.rainTime = lighting.time;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform mat4 reflMatrix;\nvarying vec4 vReflUv;\nvarying vec2 vGroundXZ;",
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vec4 reflWorld = modelMatrix * vec4( transformed, 1.0 );
        vReflUv = reflMatrix * reflWorld;
        vGroundXZ = reflWorld.xz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D tReflect;
        uniform sampler2D puddleMap;
        uniform float reflStrength, rainRings, rainTime;
        varying vec4 vReflUv;
        varying vec2 vGroundXZ;
        // Raindrop rings on standing water. Each 0.5 m cell of two offset grids holds one drop at a
        // time, on its own phase; a ring spreads to 30% of the cell and fades, so it never crosses
        // into a neighbour and one cell lookup per grid is enough. Returns a sideways nudge for the
        // reflection lookup, strongest on the ring's crest.
        float ringHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
        vec2 rainRipple( vec2 p, float t ) {
          vec2 nudge = vec2( 0.0 );
          for ( int k = 0; k < 2; k++ ) {
            vec2 q = p * 2.0 + float( k ) * vec2( 0.37, 0.71 );
            vec2 cell = floor( q );
            float h = ringHash( cell + float( k ) * 17.0 );
            vec2 centre = cell + 0.3 + 0.4 * vec2( h, ringHash( cell + 5.3 ) );
            float age = fract( t * ( 0.9 + 0.5 * h ) + h * 7.0 );
            vec2 away = q - centre;
            float d = length( away );
            float w = ( d - age * 0.3 ) * 45.0;
            float crest = sin( w ) * exp( - w * w * 0.08 ) * ( 1.0 - age );
            nudge += away / max( d, 1e-3 ) * crest;
          }
          return nudge;
        }`,
      )
      .replace(
        "#include <opaque_fragment>",
        `
        if ( reflStrength > 0.0 && vReflUv.w > 0.0 ) {
          vec2 ruv = vReflUv.xy / vReflUv.w;
          // Fade out at the texture border instead of stretching clamped edge pixels into streaks.
          float edge = min( min( ruv.x, 1.0 - ruv.x ), min( ruv.y, 1.0 - ruv.y ) );
          float border = smoothstep( 0.0, 0.04, edge );
          float puddle = smoothstep( 0.55, 0.62, texture2D( puddleMap, vGroundXZ * 0.021 ).r * 0.7 + texture2D( puddleMap, vGroundXZ * 0.093 + 0.37 ).r * 0.3 );
          // a wet road smears reflections toward the viewer; a puddle is a clean mirror
          float smear = ( 1.0 - puddle ) * 0.01;
          // rings only near the camera, where they are several pixels across
          float ringFade = rainRings * puddle * ( 1.0 - smoothstep( 8.0, 26.0, length( vViewPosition ) ) );
          if ( ringFade > 0.0 ) ruv += rainRipple( vGroundXZ, rainTime ) * 0.0035 * ringFade;
          // Eight taps a few texels apart would leave gaps (repeated bars around reflected tail
          // lamps). Each tap reads the mip level whose texels are as wide as the tap spacing, so
          // neighbours overlap into one smooth streak. (A random per-tap offset hid the bars before,
          // but near the camera its road-space cells were several pixels wide and showed as blocks.)
          float lod = log2( max( 1.0, smear * float( textureSize( tReflect, 0 ).y ) ) );
          vec3 refl = vec3( 0.0 );
          for ( int k = 0; k < 8; k++ ) refl += textureLod( tReflect, clamp( ruv + vec2( 0.0, ( float( k ) - 3.5 ) * smear ), vec2( 0.0 ), vec2( 1.0 ) ), lod ).rgb;
          refl /= 8.0;
          float ndv = clamp( dot( normalize( normal ), normalize( vViewPosition ) ), 0.0, 1.0 );
          float fres = 0.03 + 0.97 * pow( 1.0 - ndv, 5.0 );
          float k = border * reflStrength * ${gloss.toFixed(2)} * clamp( fres * ( 0.55 + 0.9 * puddle ) + 0.12 * puddle, 0.0, 0.92 );
          outgoingLight = mix( outgoingLight, refl, k );
        }
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `wet-${gloss}-${prevKey}`;
  material.needsUpdate = true;
  return material;
}
