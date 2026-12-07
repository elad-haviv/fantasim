/**
 * A diagnostic page (shader-bench.html): builds the map shader with one part stubbed out at a time and times each
 * build, so the slow part on a given graphics driver can be found by measurement. Not linked from the app.
 */
import { FRAGMENT, VERTEX } from '@fantasim/render';
import { FRAGMENT_BEFORE } from './benchBefore';

/** Replace the body of the function that starts with `head` (up to its matching brace) with `body`. */
function stub(src: string, head: string, body: string): string {
  const at = src.indexOf(head);
  if (at < 0) throw new Error('not found: ' + head);
  let i = at + head.length, depth = 1;
  while (depth > 0 && i < src.length) {
    const ch = src[i++];
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
  }
  return src.slice(0, at) + head + body + '}' + src.slice(i);
}
function swap(src: string, from: string, to: string): string {
  if (!src.includes(from)) throw new Error('not found: ' + from);
  return src.split(from).join(to);
}

const CELL = 'float cell(vec3 p,uint s){';
const FB = 'float fb(vec3 q,int oct,float gain,float lac,uint s,float fpx,int kind){';
const LAYER = 'float layerV(int i,vec3 p,float px){';
const PROBE = 'vec4 probe(int i,vec3 r,float h,float px,bool tri,bool want){';
const CDAT = 'vec4 cdat(vec3 v,vec2 w){';
const GN = 'float gn(vec3 p,uint s){';
const IMG = 'vec4 img(int s,vec3 p){';
const BLEND = 'float blendH(int b,float h,float v,float op){';

const VARIANTS: [string, (s: string) => string, string?][] = [
  ['shader before the one-loop rewrite', () => FRAGMENT_BEFORE],
  ['full shader', (s) => s],
  ['full shader again', (s) => s],
  ['layer pattern stubbed', (s) => stub(s, LAYER, 'return gn(p,uint(i));')],
  ['probe without its loop', (s) => stub(s, PROBE, 'return vec4(1.,0.,0.,layerV(i,r,px));')],
  ['cell noise stubbed', (s) => stub(s, CELL, 'return .5;')],
  ['fractal sum stubbed (one noise read)', (s) => stub(s, FB, 'return gn(q,s);')],
  ['cell noise and fractal sum both stubbed', (s) => stub(stub(s, CELL, 'return .5;'), FB, 'return gn(q,s);')],
  ['noise function stubbed', (s) => stub(s, GN, 'return fract(p.x+p.y+p.z+float(s))*2.-1.;')],
  ['picture reads stubbed', (s) => stub(s, IMG, 'return vec4(.5);')],
  ['height blend modes stubbed', (s) => stub(s, BLEND, 'return h+v*.5*op;')],
  ['cell data lookups stubbed', (s) => stub(s, CDAT, 'return vec4(0.);')],
  ['layer pattern and cell data stubbed', (s) => stub(stub(s, LAYER, 'return gn(p,uint(i));'), CDAT, 'return vec4(0.);')],
];

const out = document.getElementById('out')!, state = document.getElementById('state')!;
const say = (line: string) => (out.textContent += line + '\n');

async function time(gl: WebGL2RenderingContext, par: { COMPLETION_STATUS_KHR: number } | null, frag: string) {
  // A fresh constant in the source keeps the browser's shader cache from answering.
  const salted = frag.replace('out vec4 o;', `out vec4 o;const float SALT=${Math.random().toFixed(9)};`).replace('float al=clamp(edge+.5,0.,1.);', 'float al=clamp(edge+.5+SALT*1e-9,0.,1.);');
  const t0 = performance.now();
  const mk = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return sh;
  };
  const prog = gl.createProgram()!;
  const vs = mk(gl.VERTEX_SHADER, VERTEX), fs = mk(gl.FRAGMENT_SHADER, salted);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (par) while (!gl.getProgramParameter(prog, par.COMPLETION_STATUS_KHR)) await new Promise((r) => setTimeout(r, 50));
  const ok = gl.getProgramParameter(prog, gl.LINK_STATUS) as boolean;
  const ms = performance.now() - t0;
  const log = ok ? '' : ((gl.getShaderInfoLog(fs) || '') + ' ' + (gl.getProgramInfoLog(prog) || '')).slice(0, 300);
  // The first draw can cost a second build on some drivers, so it is timed too: once to the canvas, once to a texture.
  let draw = 0, drawTex = 0;
  if (ok) {
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(gl.getUniformLocation(prog, 'uOne'), 1);
    gl.uniform1f(gl.getUniformLocation(prog, 'uK'), 4);
    const px = new Uint8Array(4);
    const once = () => {
      const t = performance.now();
      gl.viewport(0, 0, 8, 8);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return performance.now() - t;
    };
    draw = once();
    const tex = gl.createTexture(), fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 8, 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    drawTex = once();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    gl.deleteBuffer(buf);
  }
  gl.deleteProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return { ok, ms, log, draw, drawTex };
}

async function main() {
  const gl = document.createElement('canvas').getContext('webgl2', { preserveDrawingBuffer: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return void (state.textContent = 'No WebGL2 here.');
  const par = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  say('Renderer: ' + (dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)));
  say('Parallel compile: ' + (par ? 'yes' : 'no') + ' · shader source: ' + FRAGMENT.length + ' characters');
  say('');
  let n = 0;
  for (const [name, make] of VARIANTS) {
    state.textContent = `Building ${++n} of ${VARIANTS.length}: ${name}…`;
    try {
      const r = await time(gl, par, make(FRAGMENT));
      say(`${(r.ms / 1000).toFixed(1).padStart(6)} s build · first draw ${(r.draw / 1000).toFixed(1)} s · first draw to a texture ${(r.drawTex / 1000).toFixed(1)} s  ${r.ok ? '' : 'FAILED '}${name}${r.log ? '  [' + r.log + ']' : ''}`);
    } catch (err) {
      say(`     -    ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (gl.isContextLost()) return void (state.textContent = 'The graphics context was lost. Stopped.');
  }
  state.textContent = 'Done. Copy the text below.';
  document.title = 'Done · shader build timing';
}
void main();
