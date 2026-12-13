/* Pure four-arm data-coordinate quadrants. Browser/worker: FacsQuadrant;
 * CommonJS: require('./quadrant.js'). No DOM or external dependencies.
 * q = {version:1,xTop,xBottom,yLeft,yRight,sector:'--'|'+-'|'-+'|'++'}.
 * normalize(q) -> fresh validated q; compile(q) -> (x,y) => boolean;
 * classify(q,x,y) -> sector, or null for nonfinite/non-number coordinates.
 * segments(q,[xmin,xmax],[ymin,ymax]) -> {arms:[{id,a,b}],connector:{a,b}|null,
 *   center:[x,y]}. Invisible arms are omitted; center is the junction midpoint.
 * polygon(q,xRange,yRange) -> unique unclosed vertices of the closed visible
 *   sector outline (possibly concave); [] when invisible. Line/point viewports
 *   return at most two vertices. Polygon closure does not encode half-open ties.
 * move(q,'top'|'bottom'|'left'|'right'|'all',dx,dy) -> fresh validated q.
 * Ranges are ordered finite pairs; equal limits are valid. Units are the same
 * numeric data space as events, never CSS pixels. No API mutates its arguments.
 *
 * Default junctions A=(xTop,yLeft), B=(xBottom,yRight), N/W at A, S/E at B.
 * Alternate iff xTop>xBottom && yLeft<yRight: A=(xTop,yRight), B=(xBottom,yLeft),
 * N/E at A, S/W at B. Membership uses ordered half-open tests, NOT ray priority:
 * coincident arms may overlap. The connector belongs to ++ by default, +- in
 * the alternate topology; with equal threshold pairs the old >= cross is exact.
 */
(function (root) {
  'use strict';
  const fields = ['version', 'xTop', 'xBottom', 'yLeft', 'yRight', 'sector'];
  const sectors = ['--', '+-', '-+', '++'];
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  function fail(message) { throw new TypeError('Quadrant: ' + message); }
  function number(n, label) { if (!finite(n)) fail(label + ' must be a finite number'); return n; }
  function normalize(q) {
    if (!q || typeof q !== 'object' || Array.isArray(q)) fail('expected a quadrant object');
    if (Object.keys(q).some(k => !fields.includes(k))) fail('unknown quadrant field');
    if (q.version !== 1) fail('version must be 1');
    if (!sectors.includes(q.sector)) fail('invalid sector');
    return {version:1, xTop:number(q.xTop,'xTop'), xBottom:number(q.xBottom,'xBottom'),
      yLeft:number(q.yLeft,'yLeft'), yRight:number(q.yRight,'yRight'), sector:q.sector};
  }
  function range(v, label) {
    if (!Array.isArray(v) || v.length !== 2) fail(label + ' must be an ordered finite pair');
    const a = number(v[0],label), b = number(v[1],label);
    if (a > b) fail(label + ' must be ordered');
    return [a,b];
  }

  // Exact dyadics are only needed for ambiguous orientation and display clipping.
  // The event fast path uses independent positive power-of-two axis scales.
  const bytes = new DataView(new ArrayBuffer(8));
  function dyadic(x) {
    if (x === 0) return [0n,0];
    bytes.setFloat64(0,x,false);
    const hi = bytes.getUint32(0,false), lo = bytes.getUint32(4,false);
    const exponent = (hi >>> 20) & 2047;
    let n = (BigInt(hi & 1048575) << 32n) | BigInt(lo);
    if (exponent) n |= 1n << 52n;
    if (hi >>> 31) n = -n;
    return [n,exponent ? exponent-1075 : -1074];
  }
  function add(a,b) {
    const e = Math.min(a[1],b[1]);
    return [(a[0] << BigInt(a[1]-e)) + (b[0] << BigInt(b[1]-e)),e];
  }
  function sub(a,b) { return add(a,[-b[0],b[1]]); }
  function mul(a,b) { return [a[0]*b[0],a[1]+b[1]]; }
  function det(ax,ay,bx,by,x,y) {
    const dx = sub(dyadic(bx),dyadic(ax)), dy = sub(dyadic(by),dyadic(ay));
    return sub(mul(dx,sub(dyadic(y),dyadic(ay))),mul(dy,sub(dyadic(x),dyadic(ax))))[0];
  }
  function axisScale(a,b,p) {
    const m = Math.max(Math.abs(a),Math.abs(b),Math.abs(p));
    if (!m) return 1;
    const e = Math.min(1023,Math.max(-1023,Math.floor(Math.log2(m))));
    return Math.pow(2,-e);
  }
  function orient(ax,ay,bx,by,x,y) {
    const sx = axisScale(ax,bx,x), sy = axisScale(ay,by,y);
    const dx = bx*sx-ax*sx, px = x*sx-ax*sx;
    const dy = by*sy-ay*sy, py = y*sy-ay*sy;
    const l = dx*py, r = dy*px, d = l-r;
    // This is a proven sign filter, not a geometric tolerance. Uncertain signs,
    // zeros and underflow are evaluated exactly as binary64 input rationals.
    const tiny = 2.2250738585072014e-308;
    const safeProduct = (v,a,b) => a === 0 || b === 0 || Math.abs(v) >= tiny;
    if (Math.abs(d) > 8*Number.EPSILON*(Math.abs(l)+Math.abs(r)) &&
        safeProduct(l,dx,py) && safeProduct(r,dy,px) &&
        [ax,bx,x].every(v => !v || Math.abs(v*sx) >= tiny) &&
        [ay,by,y].every(v => !v || Math.abs(v*sy) >= tiny)) return d > 0 ? 1 : -1;
    const exact = det(ax,ay,bx,by,x,y);
    return exact > 0n ? 1 : exact < 0n ? -1 : 0;
  }
  function classifyNormalized(q,x,y) {
    if (!finite(x) || !finite(y)) return null;
    const t=q.xTop, b=q.xBottom, l=q.yLeft, r=q.yRight;
    const inside = x>=Math.min(t,b) && x<Math.max(t,b) && y>=Math.min(l,r) && y<Math.max(l,r);
    if (t>b && l<r) {
      if (x>=t && y>=r) return '++';
      if (x<b && y<l) return '--';
      if (inside) return orient(b,l,t,r,x,y)>0 ? '-+' : '+-';
      return x<t && y>=l ? '-+' : '+-';
    }
    if (x<t && y>=l) return '-+';
    if (x>=b && y<r) return '+-';
    if (inside) return orient(t,l,b,r,x,y)>=0 ? '++' : '--';
    return x>=t && y>=r ? '++' : '--';
  }
  function classify(q,x,y) { return classifyNormalized(normalize(q),x,y); }
  function compile(q) {
    const spec = normalize(q);
    return (x,y) => classifyNormalized(spec,x,y) === spec.sector;
  }

  // Round a positive rational times 2**e once to nearest binary64, ties to even.
  // Avoids overflowing differences, cancellation, and disappearing tiny slopes.
  function bitLength(n) { return n.toString(2).length; }
  function roundedQuotient(n,d,k) {
    if (k>=0) n <<= BigInt(k); else d <<= BigInt(-k);
    let q = n/d; const r=n%d, twice=r*2n;
    if (twice>d || (twice===d && (q&1n))) q++;
    return q;
  }
  function rational(n,d,e) {
    if (!n) return 0;
    let negative = (n<0n)!==(d<0n); n=n<0n?-n:n; d=d<0n?-d:d;
    let k = bitLength(n)-bitLength(d);
    if (k>=0 ? n<(d<<BigInt(k)) : (n<<BigInt(-k))<d) k--;
    const exponent=k+e, unit=Math.max(-1074,exponent-52);
    const v=Number(roundedQuotient(n,d,e-unit))*Math.pow(2,unit);
    return negative ? -v : v;
  }
  function midpoint(a,b) { const s=add(dyadic(a),dyadic(b)); return rational(s[0],1n,s[1]-1); }
  function interpolate(a,b,axis,value) {
    const da=dyadic(a[axis]), db=dyadic(b[axis]), dv=dyadic(value);
    const denominator=sub(db,da), numerator=sub(dv,da), j=1-axis;
    const result=add(mul(dyadic(a[j]),denominator),mul(sub(dyadic(b[j]),dyadic(a[j])),numerator));
    const other=rational(result[0],denominator[0],result[1]-denominator[1]);
    return axis===0 ? [value,other] : [other,value];
  }
  function same(a,b) { return a[0]===b[0] && a[1]===b[1]; }
  function clean(vertices) {
    let p=vertices.filter((v,i) => !i || !same(v,vertices[i-1]));
    if (p.length>1 && same(p[0],p[p.length-1])) p.pop();
    let changed=true;
    while (changed && p.length>2) {
      changed=false;
      for (let i=0;i<p.length;i++) {
        const a=p[(i+p.length-1)%p.length], b=p[i], c=p[(i+1)%p.length];
        if (same(a,c) || orient(a[0],a[1],c[0],c[1],b[0],b[1])===0) {
          p.splice(i,1); changed=true; break;
        }
      }
    }
    if (p.length===2 && same(p[0],p[1])) p.pop();
    return p;
  }
  function clipPolygon(vertices,xr,yr) {
    let p=vertices;
    for (const [axis,value,greater] of [[0,xr[0],true],[0,xr[1],false],[1,yr[0],true],[1,yr[1],false]]) {
      if (!p.length) break;
      const out=[]; let a=p[p.length-1], ina=greater?a[axis]>=value:a[axis]<=value;
      for (const b of p) {
        const inb=greater?b[axis]>=value:b[axis]<=value;
        if (ina!==inb) out.push(interpolate(a,b,axis,value));
        if (inb) out.push(b.slice());
        a=b; ina=inb;
      }
      p=out;
    }
    return clean(p);
  }
  function junctions(q) {
    const alt=q.xTop>q.xBottom && q.yLeft<q.yRight;
    return {alt, a:[q.xTop,alt?q.yRight:q.yLeft], b:[q.xBottom,alt?q.yLeft:q.yRight]};
  }
  function clipSegment(a,b,xr,yr) {
    a=a.slice(); b=b.slice();
    for (const [axis,value,greater] of [[0,xr[0],true],[0,xr[1],false],[1,yr[0],true],[1,yr[1],false]]) {
      const ina=greater?a[axis]>=value:a[axis]<=value, inb=greater?b[axis]>=value:b[axis]<=value;
      if (!ina && !inb) return null;
      if (ina!==inb) { const p=interpolate(a,b,axis,value); if (!ina) a=p; else b=p; }
    }
    return {a,b};
  }
  function segments(input,xRange,yRange) {
    const q=normalize(input), xr=range(xRange,'xRange'), yr=range(yRange,'yRange');
    const {alt,a,b}=junctions(q), arms=[];
    const top=a, bottom=b, left=alt?b:a, right=alt?a:b;
    function arm(id,p,end) { const s=clipSegment(p,end,xr,yr); if (s) arms.push({id,...s}); }
    arm('top',top,[top[0],Math.max(top[1],yr[1])]);
    arm('bottom',bottom,[bottom[0],Math.min(bottom[1],yr[0])]);
    arm('left',left,[Math.min(left[0],xr[0]),left[1]]);
    arm('right',right,[Math.max(right[0],xr[1]),right[1]]);
    return {arms,connector:clipSegment(a,b,xr,yr),center:[midpoint(a[0],b[0]),midpoint(a[1],b[1])]};
  }
  function polygon(input,xRange,yRange) {
    const q=normalize(input), xr=range(xRange,'xRange'), yr=range(yRange,'yRange');
    const {alt,a,b}=junctions(q), t=q.xTop, s=q.xBottom, l=q.yLeft, r=q.yRight;
    const L=Math.min(xr[0],t,s), R=Math.max(xr[1],t,s), B=Math.min(yr[0],l,r), T=Math.max(yr[1],l,r);
    let p;
    if (alt) {
      if (q.sector==='++') p=[a,[R,r],[R,T],[t,T]];
      else if (q.sector==='--') p=[[L,B],[s,B],b,[L,l]];
      else if (q.sector==='-+') p=[[L,l],b,a,[t,T],[L,T]];
      else p=[[s,B],[R,B],[R,r],a,b];
    } else {
      if (q.sector==='-+') p=[[L,l],a,[t,T],[L,T]];
      else if (q.sector==='+-') p=[[s,B],[R,B],[R,r],b];
      else if (q.sector==='++') p=[a,b,[R,r],[R,T],[t,T]];
      else p=[[L,B],[s,B],b,a,[L,l]];
    }
    return clipPolygon(clean(p),xr,yr);
  }
  function move(input,arm,dx,dy) {
    const q=normalize(input); number(dx,'dx'); number(dy,'dy');
    if (arm==='top' || arm==='all') q.xTop+=dx;
    if (arm==='bottom' || arm==='all') q.xBottom+=dx;
    if (arm==='left' || arm==='all') q.yLeft+=dy;
    if (arm==='right' || arm==='all') q.yRight+=dy;
    if (!['top','bottom','left','right','all'].includes(arm)) fail('invalid arm');
    return normalize(q);
  }
  const api=Object.freeze({normalize,compile,classify,segments,polygon,move});
  if (typeof module==='object' && module.exports) module.exports=api;
  else root.FacsQuadrant=api;
})(typeof globalThis!=='undefined' ? globalThis : this);
