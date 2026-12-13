import sys
import zipfile
from pathlib import Path
import pytest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import facs_core as c
from archives import unpack_zip
from exploration import export_events
from proposals import propose_geometry


@pytest.mark.parametrize('typ',['logicle','hyperlog'])
@pytest.mark.parametrize('params',[{'T':0},{'T':-1},{'M':0},{'W':5},{'W':-1},{'A':5},{'A':-2}])
def test_transform_domains(typ,params):
    with pytest.raises(ValueError,match='invalid domain'):
        c.load_plan({'transforms':{'x':{'type':typ,**params}}})


@pytest.mark.parametrize('typ',['logicle','hyperlog','biex','asinh','log10','linear'])
def test_transforms_preserve_nonfinite(typ):
    import numpy as np
    output=c._transform(np.array([-np.inf,np.nan,np.inf,-1.,0.,1.]),{'type':typ})
    assert np.all(np.isnan(output[:3]))
    assert np.all(np.isfinite(output[4:]))


def test_hyperlog_zero_width():
    with pytest.raises(ValueError):
        c.load_plan({'transforms':{'x':{'type':'hyperlog','W':0}}})
    c.load_plan({'transforms':{'x':{'type':'logicle','W':0}}})


def test_sidecars_protected(tmp_path):
    output=tmp_path/'events.csv'
    Path(str(output)+'.manifest.json').write_text('preserve',encoding='utf-8')
    with pytest.raises(ValueError,match='sidecar exists'):
        export_events('missing.fcs',{},['a'],output)
    assert Path(str(output)+'.manifest.json').read_text(encoding='utf-8')=='preserve'
    output=tmp_path/'gate.json'
    Path(str(output)+'.plan.json').write_text('preserve',encoding='utf-8')
    with pytest.raises(ValueError,match='sidecar exists'):
        propose_geometry('missing.fcs',{},['a','b'],output)


def test_zip_extract_only_fcs_wsp(tmp_path):
    archive=tmp_path/'test.zip'
    with zipfile.ZipFile(archive,'w') as z:
        z.writestr('experiment/sample.fcs',b'FCS3.1')
        z.writestr('experiment/workspace.wsp','<Workspace/>')
        z.writestr('experiment/run.exe','not extracted')
    r=unpack_zip(archive,tmp_path/'out')
    assert len(r['extracted'])==2
    assert not (tmp_path/'out'/'experiment'/'run.exe').exists()
    with pytest.raises(ValueError,match='empty'):
        unpack_zip(archive,tmp_path/'out')


def test_zip_slip_size_and_duplicates(tmp_path):
    for i,members in enumerate([
        [('../evil.fcs',b'x')],
        [('C:/evil.fcs',b'x')],
        [('a.fcs',b'x'*20)],
        [('a.fcs',b'x'),('A.fcs',b'y')]
    ]):
        f=tmp_path/f'{i}.zip'
        with zipfile.ZipFile(f,'w') as z:
            for name,data in members:z.writestr(name,data)
        with pytest.raises(ValueError):
            unpack_zip(f,tmp_path/f'out{i}',max_bytes=10)
        assert not (tmp_path/f'out{i}').exists()
