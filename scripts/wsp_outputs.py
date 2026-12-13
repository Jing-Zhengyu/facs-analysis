"""Full-event WSP gate intensity summaries and offline gate visualization."""
from pathlib import Path
import numpy as np
import facs_core as c
from wsp_tools import inspect_workspace,workspace_session


def workspace_report(path,fcs_root,out_dir,sample_ids=None,channels=None,max_plots=12):
    if max_plots<0 or max_plots>100:
        raise ValueError('max_plots must be 0..100 per sample')
    inv=inspect_workspace(path,fcs_root)
    selected=inv['samples']
    if sample_ids is not None:
        wanted={str(x) for x in sample_ids}
        if not wanted.issubset({x['sample_id'] for x in selected}):
            raise ValueError('sample_ids must be exact XML sample IDs from wsp-inspect')
        selected=[x for x in selected if x['sample_id'] in wanted]
    out=Path(out_dir).resolve()
    if out.exists() and any(out.iterdir()):
        raise ValueError('Output directory must be new or empty')
    out.mkdir(parents=True,exist_ok=True)
    stats=[];files=[];failures=[];inputs=[];done=[]
    for record in selected:
        sid=record['sample_id']
        try:
            ext=workspace_session(path,fcs_root,sid)
            before=c.fingerprint(record['resolution']['path'])
            ext.workspace.analyze_samples(sample_id=ext.flowkit_sample_id,use_mp=False,cache_events=False,verbose=False)
            # get_gate_events(source='comp') honors the workspace compensation, not a newly inferred matrix.
            source='comp' if ext.workspace.get_comp_matrix(ext.flowkit_sample_id) is not None else 'raw'
            df=ext.workspace.get_gate_events(ext.flowkit_sample_id,source=source)
            events=df.iloc[:,1:].to_numpy()
            selected_channels=channels or list(ext.sample.pnn_labels)
            indices=[c.resolve_channel(ext.sample,label,{}) for label in selected_channels]
            masks=[('root',None,np.ones(len(events),dtype=bool))]
            gates=ext.strategy.get_gate_ids()
            for name,gate_path in gates:
                masks.append((name,gate_path,ext.workspace.get_gate_membership(ext.flowkit_sample_id,name,gate_path)))
            for name,gate_path,mask in masks:
                for channel,index in zip(selected_channels,indices):
                    stats.append({'sample_id':sid,'sample_name':record['name'],'gate':name,
                                  'gate_path':list(gate_path) if gate_path else [],'channel':channel,'space':source,
                                  **c.channel_statistics(events[mask,index])})
            figs=[];plotted=[];plot_errors=[]
            for name,gate_path in gates:
                if len(figs)>=max_plots:
                    break
                try:
                    figure=ext.workspace.plot_gate(ext.flowkit_sample_id,name,gate_path,subsample_count=30000,random_seed=42)
                    figs.append(figure);plotted.append({'gate':name,'gate_path':list(gate_path)})
                except Exception as exc:
                    plot_errors.append({'sample_id':sid,'gate':name,'gate_path':list(gate_path),'error':str(exc),'stage':'plot'})
            dest=out/('sample_'+c.safe_name(sid)+'_'+c.safe_name(record['name']))
            dest.mkdir(parents=True,exist_ok=True)
            if figs:
                from bokeh.embed import file_html
                from bokeh.layouts import gridplot
                from bokeh.resources import INLINE
                html=file_html(gridplot(figs,ncols=2),INLINE,title='Imported WSP gates: '+record['name'])
                with (dest/'gates.html').open('x',encoding='utf-8') as handle:
                    handle.write(html)
                files.append(str(dest/'gates.html'))
            if before!=c.fingerprint(record['resolution']['path']):
                raise RuntimeError('Input FCS changed during report')
            inputs.append(before)
            c.write_json(dest/'provenance.json',ext.to_dict())
            done.append({'sample_id':sid,'gate_count':len(gates),'statistics_space':source,'plotted':plotted,'plot_failures':plot_errors})
            failures.extend(plot_errors)
        except Exception as exc:
            failures.append({'sample_id':sid,'stage':'sample','error':str(exc),'error_type':type(exc).__name__})
    c.write_csv(out/'intensity_statistics.csv',stats)
    c.write_json(out/'failures.json',failures)
    c.write_json(out/'manifest.json',{'workspace':c.fingerprint(path),'inputs':inputs,'samples':done,'versions':c.versions(),
                 'warnings':inv['warnings'],'note':'Full events for gate intensity summaries. Gate plots may display <=30000 sampled events. WSP imported with its own compensation and transforms; ellipse approximation may alter membership.'})
    return {'out_dir':str(out),'sample_count':len(done),'failure_count':len(failures),'failures':failures,
            'statistics':str(out/'intensity_statistics.csv'),'plots':files}
