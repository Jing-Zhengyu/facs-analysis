"""Numerical tests use generated FCS with known answers; never private data."""
import io
import json
import sys
from pathlib import Path

import numpy as np
import pytest
import flowio
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import facs_core as c
from exploration import sensitivity, export_events


@pytest.fixture
def fcs(tmp_path):
    # A known 2-detector spillover: observed = true @ spill; scatter/time unaffected.
    truth=np.array([[0,0],[1,0],[0,1],[10,20],[100,200],[-5,10]],dtype=float)
    spill=np.array([[1,.2],[.1,1.]])
    raw=np.column_stack([np.arange(6)+100,np.arange(6)+10,truth@spill,np.arange(6)])
    file=tmp_path/'known.fcs'
    with file.open('wb') as out:
        flowio.create_fcs(out,raw.flatten().tolist(),['FSC-A','SSC-A','FL1-A','FL2-A','Time'],
                          opt_channel_names=['','','marker','marker',''],
                          metadata_dict={'spillover':'2,FL1-A,FL2-A,1,0.2,0.1,1','cyt':'Test cytometer'})
    return file,truth,raw


def test_metadata(fcs):
    f,_,_=fcs
    m=c.inspect_fcs(f)
    assert m['event_count']==6
    assert m['channels'][2]['pnn']=='FL1-A'
    assert m['channels'][2]['pns']=='marker'
    assert m['cytometer']=='Test cytometer'


def test_compensation_orientation_and_alias(fcs):
    f,truth,_=fcs
    p=c.load_plan({'compensation':'embedded','panel':{'GFP':'FL1-A'}})
    sample=c.load_sample(f)
    actual=c.event_space(sample,p,'comp')[:,2:4]
    np.testing.assert_allclose(actual,truth,atol=1e-5)
    assert c.resolve_channel(sample,'GFP',p)==2
    with pytest.raises(ValueError,match='expected one match'):
        c.resolve_channel(sample,'marker',p)
    custom=c.load_plan({'compensation':{'detectors':['FL1-A','FL2-A'],'matrix':[[1,.2],[.1,1]]}})
    np.testing.assert_allclose(c.event_space(sample,custom,'comp')[:,2:4],truth,atol=1e-5)


def test_gates_and_denominators(fcs):
    f,_,_=fcs
    p=c.load_plan({'compensation':'embedded','gates':[
        {'id':'cells','type':'rectangle','dimensions':[{'channel':'FSC-A','min':101,'max':105}]},
        {'id':'positive','parent':'cells','type':'rectangle','space':'comp','dimensions':[{'channel':'FL1-A','min':5}]},
        {'id':'negative','parent':'cells','type':'boolean','operator':'not','refs':['positive']},
        {'id':'both','type':'boolean','operator':'or','refs':['positive','negative']}
    ],'statistics':[{'gate':'positive','channel':'FL1-A','space':'comp','denominator':'cells'}]})
    sample=c.load_sample(f)
    masks=c.evaluate(sample,p)
    assert masks['cells'].sum()==4
    assert masks['positive'].sum()==2
    assert masks['negative'].sum()==2
    assert masks['both'].sum()==4
    rec=c.analyze_sample(f,p)
    stat=rec['statistics'][0]
    assert stat['percent_reference']==50
    assert stat['median']==pytest.approx(55,abs=1e-4)
    assert rec['gates'][2]['percent_parent']==50


def test_transforms_not_implicitly_statistics(fcs):
    f,_,_=fcs
    p=c.load_plan({'transforms':{'FL1-A':{'type':'asinh','cofactor':10}}})
    sample=c.load_sample(f)
    before=c.event_space(sample,p,'raw').copy()
    transformed=c.event_space(sample,p,'transformed')
    np.testing.assert_allclose(transformed[:,2],np.arcsinh(before[:,2]/10))
    np.testing.assert_array_equal(c.event_space(sample,p,'raw'),before)
    assert c.analyze_sample(f,p)['statistics'][2]['space']=='raw'


def test_polygon_ellipse(fcs):
    f,_,_=fcs
    p=c.load_plan({'gates':[
        {'id':'polygon','type':'polygon','dimensions':[{'channel':'FSC-A'},{'channel':'SSC-A'}],
         'vertices':[[100.5,9],[104.5,9],[104.5,16],[100.5,16]]},
        {'id':'ellipse','type':'ellipse','dimensions':[{'channel':'FSC-A'},{'channel':'SSC-A'}],
         'center':[102,12],'covariance':[[1,0],[0,1]],'distance_square':.5}
    ]})
    masks=c.evaluate(c.load_sample(f),p)
    assert masks['polygon'].sum()==4
    assert masks['ellipse'].sum()==1


def test_empty_population_and_gmean(fcs):
    f,_,_=fcs
    p=c.load_plan({'gates':[{'id':'empty','type':'rectangle','dimensions':[{'channel':'FSC-A','min':9999}]}],
                   'statistics':[{'gate':'empty','channel':'FL1-A'}]})
    rec=c.analyze_sample(f,p)
    assert rec['statistics'][0]['n']==0
    assert rec['statistics'][0]['median'] is None
    assert c.channel_statistics([0,1,-2])['geometric_mean'] is None
    assert c.channel_statistics([1,4])['geometric_mean']==pytest.approx(2)


def test_validation(fcs):
    with pytest.raises(ValueError,match='Double compensation'):
        c.load_plan({'data_state':'already_compensated','compensation':'embedded'})
    with pytest.raises(ValueError,match='parent must exist'):
        c.load_plan({'gates':[{'id':'bad','type':'rectangle','parent':'unknown'}]})
    with pytest.raises(ValueError,match='singular'):
        c.load_plan({'compensation':{'detectors':['a','b'],'matrix':[[1,1],[1,1]]}})
    with pytest.raises(ValueError,match='min must be below'):
        c.load_plan({'gates':[{'id':'bad','type':'rectangle','dimensions':[{'channel':'x','min':3,'max':2}]}]})
    with pytest.raises(ValueError,match='unique'):
        c.load_plan({'gates':[{'id':'root','type':'rectangle'}]})


def test_batch_readonly_and_failures(fcs,tmp_path):
    f,_,_=fcs
    before=c.fingerprint(f)
    out=tmp_path/'run'
    result=c.run_batch([f],{},out)
    assert result['success_count']==1 and result['failure_count']==0
    assert c.fingerprint(f)==before
    with pytest.raises(ValueError,match='empty'):
        c.run_batch([f],{},out)
    bad_plan={'panel':{'missing':'no-such-channel'}}
    result=c.run_batch([f],bad_plan,tmp_path/'bad_run')
    assert result['success_count']==0 and result['failure_count']==1
    assert (tmp_path/'bad_run'/'manifest.json').is_file()
    assert len(json.loads((tmp_path/'bad_run'/'failures.json').read_text()))==1


def test_output_collision_id(tmp_path):
    assert c.unique_sample_id(tmp_path/'a'/'test.fcs')!=c.unique_sample_id(tmp_path/'b'/'test.fcs')


def test_threshold_sensitivity_export(fcs,tmp_path):
    f,_,_=fcs
    p=c.load_plan({'compensation':'embedded'})
    r=c.propose_threshold([f],p,'FL1-A',percentile=90)
    assert r['status']=='proposal' and r['threshold']>0
    assert r['per_control'][0]['n']==6
    out=tmp_path/'sensitivity.csv'
    assert sensitivity([f],p,'FL1-A',[1,5,50],out)['rows']==3
    assert export_events(f,p,['FL1-A','FL2-A'],tmp_path/'events.csv')['events']==6


def test_logicle_and_hyperlog(fcs):
    sample=c.load_sample(fcs[0])
    for typ in ['logicle','hyperlog','biex']:
        p=c.load_plan({'transforms':{'FL1-A':{'type':typ}}})
        assert np.all(np.isfinite(c.event_space(sample,p,'transformed')))
