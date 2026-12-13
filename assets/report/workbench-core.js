/* Shared pure workbench helpers. Browser: FacsWorkbenchCore; CommonJS: require().
 * No DOM, masks, coordinate transforms, rendering, or state writes.
 *
 * segmentDistance(point, a, b) -> number
 * samplePoint(points, p, {spacing=2, maxPoints=2048}={}) -> points | new array | null
 * simplify(points, {tolerance=1.5, closed=false}={}) -> new array
 * ellipseParts(covariance, distanceSquare=1) -> {rx, ry, theta}
 * ellipseCovariance(rx, ry, theta) -> [[xx, xy], [xy, yy]]
 * renamePlanReferences(plan, oldId, newId) -> detached new JSON plan
 * deletionIds(plan, gateId) -> IDs in original plan order
 * gateContainsPoint(gate, values) -> boolean (rectangle/range only)
 *
 * Points are finite [x,y] pairs; sampling/simplification units are caller units.
 * closed:true omits the duplicate endpoint and preserves the ordinary freehand
 * fallback: <3 input vertices -> []; <3 simplified vertices -> original ring.
 * Ellipse radii include distanceSquare; covariance construction does not.
 * Reference helpers validate JSON/reference shape, not scientific gate geometry.
 * Root/unsafe/duplicate/missing target IDs are rejected, never silently repaired.
 * Rectangle values are native coordinates keyed by actual dimension.channel;
 * null/omitted bounds are unbounded, min inclusive and max exclusive. Missing or
 * nonfinite coordinate values return false. Unsupported gate types throw.
 */
(function (root) {
  'use strict';
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
  function fail(message) { throw new Error('Workbench core: ' + message); }
  function finite(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(label + ' must be finite');
    return value;
  }
  function point(value) {
    if (!Array.isArray(value) || value.length !== 2) fail('point must be a finite [x,y] pair');
    finite(value[0], 'point x'); finite(value[1], 'point y');
    return value;
  }
  function pointsArray(value) { if (!Array.isArray(value)) fail('points must be an array'); }
  function segmentDistance(p, a, b) {
    point(p); point(a); point(b);
    let dx=b[0]-a[0], dy=b[1]-a[1], x=p[0]-a[0], y=p[1]-a[1];
    let scale=Math.max(Math.abs(dx),Math.abs(dy),Math.abs(x),Math.abs(y));
    if (!Number.isFinite(scale)) {
      scale=Math.max(...p.map(Math.abs),...a.map(Math.abs),...b.map(Math.abs));
      dx=b[0]/scale-a[0]/scale; dy=b[1]/scale-a[1]/scale;
      x=p[0]/scale-a[0]/scale; y=p[1]/scale-a[1]/scale;
    } else if (scale) { dx/=scale; dy/=scale; x/=scale; y/=scale; }
    if (!scale) return 0;
    const length=dx*dx+dy*dy;
    const t=length ? Math.max(0,Math.min(1,(x*dx+y*dy)/length)) : 0;
    return Math.hypot(x-t*dx,y-t*dy)*scale;
  }
  function samplePoint(points, p, {spacing=2, maxPoints=2048}={}) {
    pointsArray(points); point(p); finite(spacing, 'spacing');
    if (spacing<0 || !Number.isSafeInteger(maxPoints) || maxPoints<1) fail('invalid sampling options');
    const last=points[points.length-1];
    // Legacy order matters: a close final point remains valid even at capacity.
    if (last && segmentDistance(p,point(last),last)<spacing) return points;
    return points.length<maxPoints ? [...points,p] : null;
  }
  function simplify(points, {tolerance=1.5, closed=false}={}) {
    pointsArray(points); for (const p of points) point(p); finite(tolerance, 'tolerance');
    if (tolerance<0 || typeof closed!=='boolean') fail('invalid simplification options');
    let input=points.slice();
    if (closed) {
      while (input.length>1 && input.at(-1)[0]===input[0][0] && input.at(-1)[1]===input[0][1]) input.pop();
      if (input.length<3) return [];
    } else if (input.length<3) return input;
    const path=closed ? [...input,input[0]] : input;
    const keep=new Set([0,path.length-1]), stack=[[0,path.length-1]];
    while (stack.length) {
      const [start,end]=stack.pop(); let best=tolerance, index=-1;
      for (let i=start+1;i<end;i++) {
        const distance=segmentDistance(path[i],path[start],path[end]);
        if (distance>best) { best=distance; index=i; }
      }
      if (index>=0) { keep.add(index); stack.push([start,index],[index,end]); }
    }
    const result=input.filter((_,i)=>keep.has(i));
    return closed && result.length<3 ? input : result;
  }
  function ellipseParts(covariance, distanceSquare=1) {
    if (!Array.isArray(covariance) || covariance.length!==2) fail('covariance must be a symmetric 2x2 matrix');
    covariance.forEach(point); finite(distanceSquare, 'distanceSquare');
    if (distanceSquare<=0) fail('distanceSquare must be positive');
    const a=covariance[0][0], b=covariance[0][1], d=covariance[1][1];
    const scale=Math.max(Math.abs(a),Math.abs(b),Math.abs(d),Math.abs(covariance[1][0]));
    // Keep the engine's symmetry tolerance for saved/imported covariances;
    // upper-triangle interpretation matches both legacy workbench paths.
    if (a<0 || d<0 || Math.abs(b-covariance[1][0])>1e-8+1e-5*Math.abs(covariance[1][0])) fail('covariance must be symmetric positive semidefinite');
    if (!scale) return {rx:0,ry:0,theta:0};
    const x=a/scale, y=b/scale, z=d/scale;
    const hi=(x+z)/2+Math.hypot((x-z)/2,y), theta=.5*Math.atan2(2*y,x-z);
    // A Schur complement avoids trace-minus-discriminant cancellation for the
    // small eigenvalue and preserves tiny diagonal entries across large scales.
    const pivot=Math.max(a,d), residual=pivot ? Math.min(a,d)-b*(b/pivot) : -Math.abs(b);
    if (residual < -32*Number.EPSILON*Math.max(Math.min(a,d),Math.abs(b*(b/(pivot || 1))))) fail('covariance must be positive semidefinite');
    const lo=hi ? Math.max(0,residual)*(pivot/scale)/hi : 0;
    const rx=Math.sqrt(scale)*(Math.sqrt(distanceSquare)*Math.sqrt(hi));
    const ry=Math.sqrt(lo)*Math.sqrt(distanceSquare);
    finite(rx, 'ellipse rx'); finite(ry, 'ellipse ry');
    return {rx,ry,theta};
  }
  function ellipseCovariance(rx, ry, theta) {
    finite(rx, 'rx'); finite(ry, 'ry'); finite(theta, 'theta');
    if (rx<0 || ry<0) fail('ellipse radii must be nonnegative');
    const c=Math.cos(theta), s=Math.sin(theta), x=rx*c, y=rx*s, u=ry*c, v=ry*s;
    const xx=x*x+v*v, xy=x*y-u*v, yy=y*y+u*u;
    [xx,xy,yy].forEach(value=>finite(value, 'ellipse covariance'));
    return [[xx,xy],[xy,yy]];
  }
  function record(value) {
    if (!value || typeof value!=='object' || Array.isArray(value)) return false;
    const proto=Object.getPrototypeOf(value);
    if (proto===null) return true;
    const constructor=Object.getOwnPropertyDescriptor(proto,'constructor');
    return Object.getPrototypeOf(proto)===null && !!constructor && own(constructor,'value') &&
      typeof constructor.value==='function' && constructor.value.name==='Object';
  }
  function json(value, stack=new Set()) {
    if (value===null || typeof value==='string' || typeof value==='boolean') return value;
    if (typeof value==='number' && Number.isFinite(value)) return value;
    if (!value || typeof value!=='object' || (!Array.isArray(value) && !record(value)) || stack.has(value)) fail('expected acyclic plain JSON data');
    stack.add(value);
    const array=Array.isArray(value), out=array ? [] : {};
    for (const key of Reflect.ownKeys(value)) {
      if (array && key==='length') continue;
      if (typeof key!=='string' || unsafe.has(key)) fail('unsafe JSON key');
      const descriptor=Object.getOwnPropertyDescriptor(value,key);
      if (!descriptor || !own(descriptor,'value') || !descriptor.enumerable) fail('accessors/nonenumerable properties are not JSON data');
      if (array && (!/^(0|[1-9]\d*)$/.test(key) || Number(key)>=value.length)) fail('extra array property is not JSON data');
      out[key]=json(descriptor.value,stack);
    }
    if (array && out.length!==value.length) fail('sparse arrays are not JSON data');
    if (array) for (let i=0;i<value.length;i++) if (!own(out,i)) fail('sparse arrays are not JSON data');
    stack.delete(value);
    return out;
  }
  function id(value, allowRoot=false) {
    if (typeof value!=='string' || !value.trim() || unsafe.has(value) || (!allowRoot && value==='root')) fail('invalid or reserved gate ID');
    return value;
  }
  function planSnapshot(input) {
    const plan=json(input);
    if (!record(plan) || !Array.isArray(plan.gates)) fail('plan.gates must be an array');
    const ids=new Set();
    for (const gate of plan.gates) {
      if (!record(gate)) fail('gate must be an object');
      id(gate.id); if (ids.has(gate.id)) fail('duplicate gate ID'); ids.add(gate.id);
      if (own(gate,'parent')) id(gate.parent,true);
      if (own(gate,'refs')) {
        if (!Array.isArray(gate.refs)) fail('gate refs must be an array');
        gate.refs.forEach(ref=>id(ref,true));
      }
      if (own(gate,'ui_exclusionFor')) id(gate.ui_exclusionFor);
      if (own(gate,'ui_exclusion')) {
        if (!record(gate.ui_exclusion)) fail('ui_exclusion must be an object');
        id(gate.ui_exclusion.boundaryId);
      }
    }
    for (const key of ['statistics','plots']) if (own(plan,key)) {
      if (!Array.isArray(plan[key])) fail(key+' must be an array');
      for (const entry of plan[key]) {
        if (!record(entry)) fail(key+' entry must be an object');
        for (const ref of ['gate','denominator']) if (entry[ref]!=null) id(entry[ref],true);
      }
    }
    return {plan,ids};
  }
  function renamePlanReferences(input, oldId, newId) {
    id(oldId); id(newId);
    const {plan,ids}=planSnapshot(input);
    if (!ids.has(oldId)) fail('rename target does not exist');
    if (oldId!==newId && ids.has(newId)) fail('new gate ID already exists');
    const rename=value=>value===oldId ? newId : value;
    for (const gate of plan.gates) {
      gate.id=rename(gate.id);
      if (own(gate,'parent')) gate.parent=rename(gate.parent);
      if (gate.refs) gate.refs=gate.refs.map(rename);
      if (own(gate,'ui_exclusionFor')) gate.ui_exclusionFor=rename(gate.ui_exclusionFor);
      if (gate.ui_exclusion) gate.ui_exclusion.boundaryId=rename(gate.ui_exclusion.boundaryId);
    }
    for (const key of ['statistics','plots']) for (const entry of plan[key] || []) {
      for (const ref of ['gate','denominator']) if (own(entry,ref)) entry[ref]=rename(entry[ref]);
    }
    return plan;
  }
  function deletionIds(input, gateId) {
    id(gateId);
    const {plan,ids}=planSnapshot(input);
    if (!ids.has(gateId)) fail('delete target does not exist');
    const dependants=new Map();
    const edge=(source,target)=>{
      if (!ids.has(source) || !ids.has(target)) return;
      if (!dependants.has(source)) dependants.set(source,new Set());
      dependants.get(source).add(target);
    };
    for (const gate of plan.gates) {
      edge(gate.parent,gate.id);
      for (const ref of gate.refs || []) edge(ref,gate.id);
      for (const pair of [gate.ui_exclusionFor,gate.ui_exclusion?.boundaryId]) if (pair) {
        edge(gate.id,pair); edge(pair,gate.id);
      }
    }
    const removed=new Set([gateId]), queue=[gateId];
    for (let i=0;i<queue.length;i++) for (const target of dependants.get(queue[i]) || []) if (!removed.has(target)) {
      removed.add(target); queue.push(target);
    }
    return plan.gates.filter(gate=>removed.has(gate.id)).map(gate=>gate.id);
  }
  function gateContainsPoint(input, values) {
    const gate=json(input);
    if (!record(gate) || gate.type!=='rectangle' || !Array.isArray(gate.dimensions) || !gate.dimensions.length) fail('rectangle dimensions required');
    if (!record(values)) fail('values must be native coordinates keyed by channel');
    const channels=new Set();
    for (const dimension of gate.dimensions) {
      if (!record(dimension)) fail('invalid rectangle dimension');
      id(dimension.channel,true);
      if (channels.has(dimension.channel)) fail('duplicate rectangle channel');
      channels.add(dimension.channel);
      if (dimension.min!=null) finite(dimension.min, 'rectangle min');
      if (dimension.max!=null) finite(dimension.max, 'rectangle max');
      if (dimension.min!=null && dimension.max!=null && dimension.min>=dimension.max) fail('rectangle min must be below max');
    }
    return gate.dimensions.every(dimension=>{
      const descriptor=Object.getOwnPropertyDescriptor(values,dimension.channel);
      if (!descriptor || !own(descriptor,'value')) return false;
      const value=descriptor.value;
      return typeof value==='number' && Number.isFinite(value) &&
        (dimension.min==null || dimension.min<=value) && (dimension.max==null || value<dimension.max);
    });
  }
  const api=Object.freeze({segmentDistance,samplePoint,simplify,ellipseParts,ellipseCovariance,
    renamePlanReferences,deletionIds,gateContainsPoint});
  if (typeof module!=='undefined' && module.exports) module.exports=api;
  root.FacsWorkbenchCore=api;
})(typeof globalThis!=='undefined' ? globalThis : this);
