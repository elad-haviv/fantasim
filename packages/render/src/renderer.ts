import { MAX_IMAGES, PackedImage, type PackedStack } from '@fantasim/core';
import { FRAGMENT, VERTEX } from './shader';
import { PROJECTIONS, type Frame, type Projection } from './view';

export type Overlay = 'none' | 'height' | 'biome' | 'water';
const OVERLAY_ID: Record<Overlay, number> = { none: 0, height: 1, biome: 2, water: 3 };

/** How the map is painted: the parchment atlas, or realistic colours as if seen from orbit. */
export type MapStyle = 'atlas' | 'satellite';
const PROJ_ID = Object.fromEntries(PROJECTIONS.map((p) => [p.value, p.id])) as Record<Projection, number>;

export interface DrawOptions {
  style: MapStyle;
  /** A cloud layer over the satellite style. The atlas has none. */
  clouds: boolean;
  overlay: Overlay;
  /** 0 to 1. */
  overlayAlpha: number;
  graticule: boolean;
  contours: boolean;
  /** Spend more per pixel for cleaner hill shading. For a map at rest, not one being dragged. */
  sharp: boolean;
}

export const THUMB_W = 64;
export const THUMB_H = 32;

/** Draws the planet with WebGL2. One full-screen triangle; all the work is in the fragment shader. */
export class MapRenderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private loc = new Map<string, WebGLUniformLocation | null>();
  private thumbFbo: WebGLFramebuffer;
  private cellTex: WebGLTexture;
  /** The layers' pictures, one texture for each place in `PackedStack.images`, and the key of what each holds. */
  private imgTex: WebGLTexture[] = [];
  private imgKey: string[] = [];
  /** Called when a picture has finished loading and the map should be drawn again. */
  onLoad: () => void = () => undefined;
  /** Device pixels per CSS pixel the canvas is currently drawn at. */
  scale = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, premultipliedAlpha: true, antialias: false });
    if (!gl) throw new Error('This browser does not offer WebGL2, which Fantasim needs to draw maps.');
    this.gl = gl;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Shader failed to compile: ' + gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('Shader failed to link: ' + gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    this.prog = prog;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    const tex = (unit: number) => {
      const t = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    this.cellTex = tex(0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([1, 0, 0, 255]));
    const thumbTex = tex(1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, THUMB_W, THUMB_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.thumbFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.thumbFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, thumbTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.uniform1i(this.u('uCell'), 0);
    // Units 2 and up hold the layers' pictures. They are blended between pixels and wrap round east to west.
    for (let k = 0; k < MAX_IMAGES; k++) {
      const t = tex(2 + k);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 0]));
      this.imgTex.push(t);
      this.imgKey.push('');
      gl.uniform1i(this.u('uImg' + k), 2 + k);
    }
    gl.activeTexture(gl.TEXTURE0);
  }

  private u(name: string) {
    let l = this.loc.get(name);
    if (l === undefined) {
      l = this.gl.getUniformLocation(this.prog, name);
      this.loc.set(name, l);
    }
    return l;
  }

  /** Size the drawing buffer. Returns true when it changed. */
  resize(cssW: number, cssH: number, scale: number): boolean {
    const w = Math.max(1, Math.round(cssW * scale)), h = Math.max(1, Math.round(cssH * scale));
    this.scale = scale;
    if (this.canvas.width === w && this.canvas.height === h) return false;
    this.canvas.width = w;
    this.canvas.height = h;
    return true;
  }

  setStack(P: PackedStack) {
    const gl = this.gl;
    gl.uniform4fv(this.u('uA'), P.a);
    gl.uniform4fv(this.u('uB'), P.b);
    gl.uniform4fv(this.u('uC'), P.c);
    gl.uniform4fv(this.u('uD'), P.d);
    gl.uniform4fv(this.u('uE'), P.e);
    gl.uniform4fv(this.u('uK1'), P.k1);
    gl.uniform4fv(this.u('uK2'), P.k2);
    gl.uniform4fv(this.u('uK3'), P.k3);
    gl.uniform1i(this.u('uNC'), P.colours);
    this.setImages(P);
    gl.uniform1i(this.u('uN'), P.n);
    gl.uniform1f(this.u('uSeed'), P.seed);
    gl.uniform1f(this.u('uSea'), P.sea);
    gl.uniform1f(this.u('uCurve'), P.curve);
    gl.uniform1f(this.u('uTemp'), P.temp);
    gl.uniform1f(this.u('uWet'), P.wet);
    gl.uniform1f(this.u('uTilt'), P.tilt);
  }

  /** Put each picture the layers use into its texture. Only pictures that changed are sent again. */
  private setImages(P: PackedStack) {
    const gl = this.gl;
    for (let k = 0; k < MAX_IMAGES; k++) {
      const im = P.images[k];
      const key = im ? im.key : '';
      if (key === this.imgKey[k]) continue;
      this.imgKey[k] = key;
      gl.activeTexture(gl.TEXTURE2 + k);
      gl.bindTexture(gl.TEXTURE_2D, this.imgTex[k]);
      if (im instanceof PackedImage) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, im.w, im.h, 0, gl.RED, gl.UNSIGNED_BYTE, im.data);
      } else {
        // Clear until a colour picture has loaded, and when there is none.
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 0]));
        if (im) {
          const el = new Image();
          el.onload = () => {
            if (this.imgKey[k] !== key) return; // replaced while it was loading
            gl.activeTexture(gl.TEXTURE2 + k);
            gl.bindTexture(gl.TEXTURE_2D, this.imgTex[k]);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
            gl.activeTexture(gl.TEXTURE0);
            this.onLoad();
          };
          el.src = im.url;
        }
      }
    }
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Overlay colours by biome id, sRGB 0..255. */
  setPalette(colors: [number, number, number][]) {
    const pal = new Float32Array(16 * 3);
    colors.slice(0, 16).forEach((c, i) => pal.set([c[0] / 255, c[1] / 255, c[2] / 255], i * 3));
    this.gl.uniform3fv(this.u('uPal'), pal);
  }

  /** The worker's cells painted on an equirectangular grid (RGBA, biome id in red). */
  setCells(w: number, h: number, data: Uint8Array) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.cellTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  draw(F: Frame, opt: DrawOptions) {
    const gl = this.gl, s = this.scale;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1i(this.u('uMode'), 0);
    gl.uniform1i(this.u('uProj'), PROJ_ID[F.proj] ?? 0);
    gl.uniform1i(this.u('uStyle'), opt.style === 'satellite' ? 1 : 0);
    gl.uniform1i(this.u('uCloud'), opt.clouds ? 1 : 0);
    gl.uniform1i(this.u('uOv'), OVERLAY_ID[opt.overlay]);
    gl.uniform1f(this.u('uOvA'), opt.overlayAlpha);
    gl.uniform1i(this.u('uGrat'), opt.graticule ? 1 : 0);
    gl.uniform1i(this.u('uCont'), opt.contours ? 1 : 0);
    gl.uniform1i(this.u('uHQ'), opt.sharp ? 1 : 0);
    gl.uniform2f(this.u('uCenter'), F.cx * s, (F.h - F.cy) * s);
    gl.uniform1f(this.u('uK'), F.k * s);
    gl.uniformMatrix3fv(this.u('uRot'), false, new Float32Array([...F.e, ...F.n, ...F.f]));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** A small greyscale picture of one layer on its own, north at the top. */
  thumbnail(layer: number): ImageData {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.thumbFbo);
    gl.viewport(0, 0, THUMB_W, THUMB_H);
    gl.uniform1i(this.u('uMode'), 2);
    gl.uniform1i(this.u('uSolo'), layer);
    gl.uniform2f(this.u('uRB'), THUMB_W, THUMB_H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const px = new Uint8ClampedArray(THUMB_W * THUMB_H * 4);
    gl.readPixels(0, 0, THUMB_W, THUMB_H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // readPixels starts at the bottom row; flip so north is up.
    const out = new Uint8ClampedArray(px.length);
    const row = THUMB_W * 4;
    for (let y = 0; y < THUMB_H; y++) out.set(px.subarray((THUMB_H - 1 - y) * row, (THUMB_H - y) * row), y * row);
    return new ImageData(out, THUMB_W, THUMB_H);
  }

  /** Wait for the GPU to finish, so a frame can be timed honestly. */
  finish() {
    this.gl.finish();
  }
}
