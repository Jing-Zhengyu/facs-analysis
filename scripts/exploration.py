"""Exploration is explicitly separate from full-event gating statistics."""
from pathlib import Path
import numpy as np
import facs_core as c


def _new(path, directory=False):
    p = Path(path).resolve()
    if p.exists() and (not directory or any(p.iterdir())):
        raise ValueError('Output exists; choose a new destination')
    if directory:
        p.mkdir(parents=True, exist_ok=True)
    else:
        p.parent.mkdir(parents=True, exist_ok=True)
    return p


def sensitivity(paths, plan, channel, thresholds, out_file, gate='root', space='comp'):
    if not thresholds or not np.all(np.isfinite(thresholds)):
        raise ValueError('Provide finite threshold values')
    out = _new(out_file)
    rows=[]
    for path in c.collect_paths(paths):
        sample=c.load_sample(path)
        masks=c.evaluate(sample,plan)
        values=c.event_space(sample,plan,space)[masks[gate],c.resolve_channel(sample,channel,plan)]
        finite=np.isfinite(values)
        for threshold in thresholds:
            positive=int(np.sum(finite & (values>=threshold)))
            rows.append({'sample_id':sample.id,'file':str(path),'parent':gate,'channel':channel,'space':space,
                         'threshold':threshold,'positive_count':positive,'parent_count':len(values),
                         'percent_parent':100*positive/len(values) if len(values) else None,'nonfinite_count':int((~finite).sum())})
    c.write_csv(out,rows)
    return {'file':str(out),'rows':len(rows),'all_events':True}


def export_events(path,plan,channels,out_file,gate='root',space='comp'):
    if Path(str(out_file)+'.manifest.json').exists():
        raise ValueError('Export manifest sidecar exists; refusing to overwrite')
    out=_new(out_file)
    sample=c.load_sample(path)
    mask=c.evaluate(sample,plan)[gate]
    idx=[c.resolve_channel(sample,x,plan) for x in channels]
    a=c.event_space(sample,plan,space)[mask][:,idx]
    event_index=np.flatnonzero(mask)
    import csv
    with out.open('w',newline='',encoding='utf-8-sig') as f:
        w=csv.writer(f)
        w.writerow(['event_index_0based',*channels])
        for i,values in zip(event_index,a):
            w.writerow([int(i),*[float(x) if np.isfinite(x) else '' for x in values]])
    c.write_json(str(out)+'.manifest.json',{'input':c.fingerprint(path),'gate':gate,'space':space,'channels':channels,'event_count':len(a),'plan':plan,'versions':c.versions()})
    return {'file':str(out),'events':len(a),'space':space}


def explore(paths,plan,channels,out_dir,gate='root',space='transformed',method='pca',clusters=0,max_events=10000):
    if len(channels)<2 or max_events<2 or clusters<0:
        raise ValueError('Exploration needs >=2 channels, >=2 max-events and nonnegative clusters')
    out=_new(out_dir,True)
    rng=np.random.default_rng(plan['seed'])
    values=[]
    ids=[]
    event_ids=[]
    inputs=[]
    per_sample=[]
    for path in c.collect_paths(paths):
        sample=c.load_sample(path)
        mask=c.evaluate(sample,plan)[gate]
        ix=np.flatnonzero(mask)
        full=len(ix)
        if full>max_events:
            ix=np.sort(rng.choice(ix,max_events,replace=False))
        a=c.event_space(sample,plan,space)[ix][:,[c.resolve_channel(sample,x,plan) for x in channels]]
        finite=np.all(np.isfinite(a),axis=1)
        values.append(a[finite]); event_ids.extend(ix[finite].tolist()); ids.extend([sample.id]*int(finite.sum()))
        per_sample.append({'sample_id':sample.id,'parent_events':full,'selected_events':int(finite.sum()),'nonfinite_excluded':int((~finite).sum())})
        inputs.append(c.fingerprint(path))
    if not values or sum(len(a) for a in values)<3:
        raise ValueError('Need >=3 finite selected events')
    a=np.vstack(values)
    means=a.mean(axis=0)
    scales=a.std(axis=0)
    if np.any(scales==0):
        raise ValueError('Constant channel cannot be standardized; remove it explicitly')
    z=(a-means)/scales
    explained=None
    if method=='pca':
        u,s,vt=np.linalg.svd(z,full_matrices=False)
        # deterministic PCA signs
        signs=np.where(vt[np.arange(len(vt)),np.argmax(np.abs(vt),axis=1)]>=0,1,-1)
        vt=vt*signs[:,None]
        embedding=z@vt[:2].T
        explained=(s*s/(s*s).sum()).tolist()
        c.write_csv(out/'loadings.csv',[{'channel':name,**{f'PC{k+1}':float(vt[k,j]) for k in range(len(vt))}} for j,name in enumerate(channels)])
    elif method=='umap':
        try:
            import umap
        except ImportError as exc:
            raise ValueError('UMAP is optional: install requirements-optional.txt into the same environment') from exc
        embedding=umap.UMAP(n_components=2,random_state=plan['seed'],n_neighbors=min(15,len(z)-1)).fit_transform(z)
    else:
        raise ValueError('Unknown method')
    labels=np.full(len(z),-1,dtype=int)
    if clusters:
        if clusters>len(z):
            raise ValueError('Cluster count exceeds sampled events')
        from scipy.cluster.vq import kmeans2
        _,labels=kmeans2(z,clusters,minit='++',seed=plan['seed'],iter=50)
    rows=[{'sample_id':ids[i],'event_index_0based':event_ids[i],'x':float(embedding[i,0]),'y':float(embedding[i,1]),'cluster':int(labels[i]) if clusters else ''} for i in range(len(z))]
    c.write_csv(out/'embedding.csv',rows)
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    fig,ax=plt.subplots(figsize=(7,5),layout='constrained')
    if clusters:
        sc=ax.scatter(embedding[:,0],embedding[:,1],c=labels,s=2,cmap='tab20',rasterized=True)
        fig.colorbar(sc,ax=ax,label='Exploratory cluster')
    else:
        for name in dict.fromkeys(ids):
            ix=np.asarray(ids)==name
            ax.scatter(embedding[ix,0],embedding[ix,1],s=2,label=name,rasterized=True)
        ax.legend(markerscale=4,fontsize=6)
    ax.set(xlabel=f'{method.upper()} 1',ylabel=f'{method.upper()} 2',title='Exploratory sampled events; no cell identity assignment')
    fig.savefig(out/'embedding.png',dpi=160); plt.close(fig)
    c.write_json(out/'manifest.json',{'method':method,'gate':gate,'space':space,'channels':channels,'standardization':{'mean':means,'std':scales},
                                    'seed':plan['seed'],'clusters':clusters,'per_sample':per_sample,'sampled_events':len(z),
                                    'explained_variance_ratio':explained,'inputs':inputs,'plan':plan,'versions':c.versions(),
                                    'warning':'Exploration only. Cluster IDs are not cell types. Cross-instrument/batch intensity alignment must be assessed; no automatic correction.'})
    return {'out_dir':str(out),'selected_events':len(z),'method':method,'clusters':clusters}
