/**
 * A diagnostic page (shader-bench.html): builds the map shader with one part stubbed out at a time and times each
 * build, so the slow part on a given graphics driver can be found by measurement. Not linked from the app.
 */
import { FRAGMENT, VERTEX } from '@fantasim/render';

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
const HEIGHT = 'float height(vec3 p,float px){';
const PAINT = 'vec3 paint(vec3 col,vec3 p,float px,float h,float e,float t,float m,float shd){';
const CDAT = 'vec4 cdat(vec3 v,vec2 w){';
const HQ = 'for(int k=0;k<nh;k++){hs[k]=height(k==0?p:k==1?p+ddx:p+ddy,px);}';

const VARIANTS: [string, (s: string) => string][] = [
  ['full shader', (s) => s],
  ['full shader again', (s) => s],
  ['cell noise stubbed', (s) => stub(s, CELL, 'return .5;')],
  ['fractal sum stubbed (one noise read)', (s) => stub(s, FB, 'return gn(q,s);')],
  ['layer pattern stubbed', (s) => stub(s, LAYER, 'return gn(p,uint(i));')],
  ['probe without its loop', (s) => stub(s, PROBE, 'return vec4(1.,0.,0.,layerV(i,r,px));')],
  ['height stubbed', (s) => stub(s, HEIGHT, 'return gn(p,1u);')],
  ['colour layers stubbed', (s) => stub(s, PAINT, 'return col;')],
  ['cell data lookups stubbed', (s) => stub(s, CDAT, 'return vec4(0.);')],
  ['one height read, no loop in main', (s) => swap(s, HQ, 'if(nh>0)hs=vec3(height(p,px));')],
  ['three height reads written out, no loop', (s) => swap(s, HQ, 'if(nh>0){hs.x=height(p,px);if(nh>1){hs.y=height(p+ddx,px);hs.z=height(p+ddy,px);}}')],
  ['layer loops with constant bounds', (s) => swap(s, 'for(int i=0;i<uN;i++){', 'for(int i=0;i<ML;i++){if(i>=uN)break;')],
  ['cell loops with constant bounds', (s) => swap(s, 'uOne;', '1;').replace('uCloud,1;', 'uCloud,uOne;')],
  ['height, colour layers and cell data all stubbed', (s) => stub(stub(stub(s, HEIGHT, 'return gn(p,1u);'), PAINT, 'return col;'), CDAT, 'return vec4(0.);')],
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
  gl.deleteProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return { ok, ms, log };
}

async function main() {
  const gl = document.createElement('canvas').getContext('webgl2');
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
      say(`${(r.ms / 1000).toFixed(1).padStart(6)} s  ${r.ok ? '' : 'FAILED '}${name}${r.log ? '  [' + r.log + ']' : ''}`);
    } catch (err) {
      say(`     -    ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (gl.isContextLost()) return void (state.textContent = 'The graphics context was lost. Stopped.');
  }
  state.textContent = 'Done. Copy the text below.';
  document.title = 'Done · shader build timing';
}
void main();
