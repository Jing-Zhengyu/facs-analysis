"""Explicit exploratory gate proposals, never unreviewed cell-identity calls."""
from pathlib import Path
import numpy as np
from scipy.stats import chi2
import facs_core as c


def propose_geometry(path, plan, channels, out_file, parent='root', space='raw', method='ellipse', coverage=.95):
    if len(channels)!=2 or not .5<coverage<1:
        raise ValueError('Provide two different channels and .5 < coverage < 1')
    out=Path(out_file)
    if out.exists() or Path(str(out)+'.plan.json').exists():
        raise ValueError('Output or candidate plan sidecar exists; refusing to overwrite')
    sample=c.load_sample(path)
    mask=c.evaluate(sample,plan)[parent]
    idx=[c.resolve_channel(sample,x,plan) for x in channels]
    if idx[0]==idx[1]:
        raise ValueError('Proposal dimensions must differ')
    a=c.event_space(sample,plan,space)[mask][:,idx]
    a=a[np.all(np.isfinite(a),axis=1)]
    if len(a)<100:
        raise ValueError('Need at least 100 finite parent events for exploratory geometry')
    dims=[{'channel':x} for x in channels]
    if method=='ellipse':
        center=np.median(a,axis=0)
        mad=np.median(np.abs(a-center),axis=0)*1.4826
        if np.any(mad<=0):
            raise ValueError('Degenerate scatter distribution; inspect manually')
        selected=a[np.sum(((a-center)/mad)**2,axis=1)<=chi2.ppf(.9,2)]
        if len(selected)<20:
            raise ValueError('Insufficient robust central events')
        center=np.median(selected,axis=0)
        cov=np.cov(selected,rowvar=False)
        if np.linalg.matrix_rank(cov)<2:
            raise ValueError('Singular scatter covariance; inspect manually')
        # Empirical distance quantile uses all finite parent events; covariance is a robust shape estimate.
        delta=a-center
        d2=np.einsum('ni,ij,nj->n',delta,np.linalg.inv(cov),delta)
        gate={'id':'candidate_central_population','parent':parent,'space':space,'type':'ellipse','dimensions':dims,
              'center':center.tolist(),'covariance':cov.tolist(),'distance_square':float(np.quantile(d2,coverage))}
        note='Robust central scatter ellipse with empirical distance coverage. This is not a validated live-cell/debris gate.'
    elif method=='singlet-band':
        x,y=a[:,0],a[:,1]
        qlo,qhi=np.quantile(x,[.01,.99])
        select=(x>=qlo)&(x<=qhi)&(x>0)&(y>0)
        if select.sum()<100:
            raise ValueError('Need positive scatter signals; confirm Area/Height channels')
        # A robust median y/x slope avoids a population-size-dependent ordinary least squares fit.
        slope=float(np.median(y[select]/x[select]))
        residual=y[select]-slope*x[select]
        low,high=np.quantile(residual,[(1-coverage)/2,1-(1-coverage)/2])
        gate={'id':'candidate_singlets','parent':parent,'space':space,'type':'polygon','dimensions':dims,
              'vertices':[[float(qlo),float(slope*qlo+low)],[float(qhi),float(slope*qhi+low)],
                          [float(qhi),float(slope*qhi+high)],[float(qlo),float(slope*qlo+high)]]}
        note='Exploratory positive Area/Height band. Verify channel pulse geometry and inspect doublets before accepting.'
    else:
        raise ValueError('Unknown proposal method')
    candidate=c.load_plan(plan)
    if any(g['id']==gate['id'] for g in candidate['gates']):
        raise ValueError('Candidate gate name exists; rename or remove it explicitly')
    candidate['gates'].append(gate)
    candidate=c.load_plan(candidate)
    masks=c.evaluate(sample,candidate)
    result={'status':'proposal','method':method,'input':c.fingerprint(path),'parent':parent,'space':space,
            'coverage_requested':coverage,'finite_parent_events':len(a),'candidate_gate':gate,
            'candidate_count':int(masks[gate['id']].sum()),'parent_count':int(mask.sum()),'note':note,
            'warning':'Review representative positive/negative samples and controls. No biological population identity is assigned.'}
    c.write_json(out,result)
    c.write_json(str(out)+'.plan.json',candidate)
    return {'proposal':str(out.resolve()),'candidate_plan':str(Path(str(out)+'.plan.json').resolve()),**result}


def add_quadrants(plan,x,y,x_threshold,y_threshold,parent='root',space='comp',prefix='Q'):
    """Quadrants as four disjoint native rectangle gates; >= threshold is positive."""
    p=c.load_plan(plan)
    for name,xpos,ypos in [('double_negative',False,False),('x_positive',True,False),('y_positive',False,True),('double_positive',True,True)]:
        p['gates'].append({'id':prefix+'_'+name,'parent':parent,'type':'rectangle','space':space,'dimensions':[
            {'channel':x,('min' if xpos else 'max'):x_threshold},{'channel':y,('min' if ypos else 'max'):y_threshold}]})
    return c.load_plan(p)
