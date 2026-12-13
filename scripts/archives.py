"""Extract only FCS/WSP members from ZIP into a fresh run directory."""
from pathlib import Path, PurePosixPath
import shutil
import zipfile
import facs_core as c


def unpack_zip(path, out_dir, max_bytes=4*1024**3):
    source=Path(path).resolve()
    if not zipfile.is_zipfile(source):
        raise ValueError('Expected ZIP; RAR/7z need an explicitly chosen external extractor')
    out=Path(out_dir).resolve()
    if out.exists() and any(out.iterdir()):
        raise ValueError('Extraction directory must be empty')
    if max_bytes<=0:
        raise ValueError('max_bytes must be positive')
    members=[];seen=set();total=0
    with zipfile.ZipFile(source) as archive:
        for item in archive.infolist():
            if item.is_dir():
                continue
            name=PurePosixPath(item.filename.replace('\\','/'))
            if name.suffix.lower() not in {'.fcs','.wsp'}:
                continue
            if name.is_absolute() or any(part in {'..',''} or ':' in part for part in name.parts):
                raise ValueError(f'Unsafe ZIP member path: {item.filename}')
            if ((item.external_attr>>16)&0o170000)==0o120000:
                raise ValueError('ZIP symbolic links are not accepted')
            dest=out.joinpath(*name.parts).resolve()
            if not dest.is_relative_to(out) or str(dest).casefold() in seen:
                raise ValueError(f'Duplicate or unsafe destination: {item.filename}')
            seen.add(str(dest).casefold())
            total+=item.file_size
            if total>max_bytes:
                raise ValueError(f'FCS/WSP expanded size exceeds explicit max-bytes limit {max_bytes}')
            members.append((item,dest))
        if not members:
            raise ValueError('ZIP contains no FCS/WSP members')
        out.mkdir(parents=True,exist_ok=True)
        written=[]
        for item,dest in members:
            dest.parent.mkdir(parents=True,exist_ok=True)
            # Exclusive creation; never overwrite even if contents change after preflight.
            with archive.open(item) as src,dest.open('xb') as dst:
                shutil.copyfileobj(src,dst,1024*1024)
            written.append({'member':item.filename,'path':str(dest),'bytes':dest.stat().st_size})
    result={'input':c.fingerprint(source),'out_dir':str(out),'extracted':written,'total_bytes':total,
            'policy':'Only FCS/WSP extracted; original ZIP unchanged. Other members skipped. Partial outputs may remain if extraction is interrupted.'}
    c.write_json(out/'extraction_manifest.json',result)
    return result
