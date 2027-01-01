#!/usr/bin/env python3
"""FACS analysis command line. Run --help for explicit, composable operations."""
from __future__ import annotations
import argparse
import json
import sys
from pathlib import Path

# Isolated mode (-I) excludes the script directory; add only this trusted source
# directory, never the input-data directory or the current working directory.
sys.path.insert(0, str(Path(__file__).resolve().parent))
SPACES = ('raw', 'comp', 'transformed')


def main(argv=None):
    parser = argparse.ArgumentParser(description='Local FCS/WSP inspection, reproducible gating, visualization and batch analysis')
    sub = parser.add_subparsers(dest='command', required=True)
    p = sub.add_parser('unpack', help='Extract only FCS/WSP from ZIP into a fresh output directory')
    p.add_argument('input')
    p.add_argument('--out', required=True)
    p.add_argument('--max-bytes', type=int, default=4*1024**3)
    p = sub.add_parser('doctor', help='Check dependencies and versions')
    p = sub.add_parser('machines', help='Show instrument reference profiles')
    p.add_argument('--id')
    p = sub.add_parser('inspect', help='Metadata only; no event loading or directory index')
    p.add_argument('inputs', nargs='+')
    p.add_argument('--machine')
    p.add_argument('--out')
    p.add_argument('--no-recursive', action='store_true')
    p = sub.add_parser('analyze', help='Analyze all events in FCS files/folders; save a reproducible run')
    p.add_argument('inputs', nargs='+')
    p.add_argument('--plan')
    p.add_argument('--out', required=True)
    p = sub.add_parser('workspace-analyze', help='Recalculate all events per workspace entry and group plan',
                       description='Analyze a facs-workspace-1 bundle. Exit 0: all succeeded; 2: any entry failures (including all failed); 1: command error.')
    p.add_argument('--workspace', required=True, help='Exported facs-workspace-1 JSON bundle')
    p.add_argument('--out', required=True, help='New or empty output directory')
    p.add_argument('--fcs-root', help='Optional target directory for recursive SHA256 source lookup; no global scan')
    p = sub.add_parser('html', help='Pack raw FCS events into a self-contained offline HTML workbench')
    p.add_argument('inputs', nargs='+')
    p.add_argument('--plan')
    p.add_argument('--out', required=True)
    p.add_argument('--max-events', type=int, default=100000, help='Per-sample embedded event cap; 0 embeds all events')
    p.add_argument('--title', default=None)
    p.add_argument('--compensation', choices=['none', 'embedded'])
    p.add_argument('--channels', nargs='+')
    p.add_argument('--seed', type=int)
    p.add_argument('--no-recursive', action='store_true')
    p = sub.add_parser('shell', aliases=['workbench'],
                       help='Copy the bundled data-free offline workbench to a new HTML file')
    p.add_argument('--out', required=True, help='New HTML file to open; the bundled copy is never modified')
    p.add_argument('--title', default=None)
    p.add_argument('--rebuild', action='store_true',
                   help='Regenerate the bundled copy from the current assets, then write it')
    p = sub.add_parser('overlay', help='Overlay all gated events with shared histogram bins')
    p.add_argument('inputs', nargs='+')
    p.add_argument('--plan')
    p.add_argument('--channel', required=True)
    p.add_argument('--gate', default='root')
    p.add_argument('--space', choices=sorted(SPACES), default='transformed')
    p.add_argument('--bins', type=int, default=150)
    p.add_argument('--out', required=True)
    p = sub.add_parser('threshold', help='Propose an explicitly control-derived positive threshold')
    p.add_argument('controls', nargs='+')
    p.add_argument('--plan')
    p.add_argument('--channel', required=True)
    p.add_argument('--gate', default='root')
    p.add_argument('--space', choices=sorted(SPACES), default='comp')
    p.add_argument('--percentile', type=float, default=99)
    p.add_argument('--out', required=True)
    p = sub.add_parser('propose-gate', help='Propose exploratory central scatter or Area/Height singlet geometry')
    p.add_argument('input')
    p.add_argument('--plan')
    p.add_argument('--channels', nargs=2, required=True)
    p.add_argument('--parent', default='root')
    p.add_argument('--space', choices=sorted(SPACES), default='raw')
    p.add_argument('--method', choices=['ellipse','singlet-band'], default='ellipse')
    p.add_argument('--coverage', type=float, default=.95)
    p.add_argument('--out', required=True)
    p = sub.add_parser('quadrants', help='Add four explicit disjoint quadrant gates to a saved plan')
    p.add_argument('--plan')
    p.add_argument('--x', required=True)
    p.add_argument('--y', required=True)
    p.add_argument('--x-threshold', type=float, required=True)
    p.add_argument('--y-threshold', type=float, required=True)
    p.add_argument('--parent', default='root')
    p.add_argument('--space', choices=sorted(SPACES), default='comp')
    p.add_argument('--prefix', default='Q')
    p.add_argument('--out', required=True)
    p = sub.add_parser('sensitivity', help='Recalculate positivity over an explicit threshold grid')
    p.add_argument('inputs', nargs='+')
    p.add_argument('--plan')
    p.add_argument('--channel', required=True)
    p.add_argument('--gate', default='root')
    p.add_argument('--space', choices=sorted(SPACES), default='comp')
    p.add_argument('--thresholds', required=True, help='Comma-separated finite values in specified space')
    p.add_argument('--out', required=True)
    p = sub.add_parser('explore', help='Explicit exploratory PCA/UMAP and optional clustering (not cell labels)')
    p.add_argument('inputs', nargs='+')
    p.add_argument('--plan')
    p.add_argument('--channels', nargs='+', required=True)
    p.add_argument('--gate', default='root')
    p.add_argument('--space', choices=sorted(SPACES), default='transformed')
    p.add_argument('--method', choices=['pca', 'umap'], default='pca')
    p.add_argument('--clusters', type=int, default=0)
    p.add_argument('--max-events', type=int, default=10000, help='Per-sample exploration cap; not used for standard gating statistics')
    p.add_argument('--out', required=True)
    p = sub.add_parser('export-events', help='Export selected event columns to CSV, without rewriting FCS')
    p.add_argument('input')
    p.add_argument('--plan')
    p.add_argument('--channels', nargs='+', required=True)
    p.add_argument('--gate', default='root')
    p.add_argument('--space', choices=sorted(SPACES), default='comp')
    p.add_argument('--out', required=True)
    p = sub.add_parser('view', help='Launch offline local interactive gates; Ctrl+C stops server')
    p.add_argument('inputs', nargs='+')
    p.add_argument('--plan')
    p.add_argument('--out', required=True)
    p.add_argument('--port', type=int, default=0)
    p.add_argument('--open', action='store_true')
    p = sub.add_parser('wsp-report', help='Summarize WSP gate intensities and save offline gate plots')
    p.add_argument('input')
    p.add_argument('--fcs-root', required=True)
    p.add_argument('--sample-ids', nargs='+')
    p.add_argument('--channels', nargs='+')
    p.add_argument('--max-plots', type=int, default=12)
    p.add_argument('--out', required=True)
    for command in ['wsp-inspect', 'wsp-analyze', 'wsp-export-gml']:
        p = sub.add_parser(command)
        p.add_argument('input')
        p.add_argument('--fcs-root', required=command != 'wsp-inspect')
        if command == 'wsp-inspect':
            p.add_argument('--out')
        elif command == 'wsp-analyze':
            p.add_argument('--out', required=True)
            p.add_argument('--sample-ids', nargs='+')
            p.add_argument('--group')
        else:
            p.add_argument('--sample-id', required=True)
            p.add_argument('--out', required=True)
    args = parser.parse_args(argv)
    core = None
    try:
        cmd = args.command
        # `shell` only copies the bundled workbench and must run on a bare Python.
        # Every analysis command loads the numerical core lazily here.
        if cmd not in {'shell', 'workbench'}:
            try:
                import facs_core as core
                from workspace_batch import load_single_plan
            except ModuleNotFoundError as exc:
                raise RuntimeError(
                    f'缺少分析依赖（{exc.name}）：请先运行 scripts/setup.ps1 或安装 requirements.txt；'
                    '`shell` 不需要这些依赖') from exc
        if cmd == 'unpack':
            from archives import unpack_zip
            result = unpack_zip(args.input, args.out, args.max_bytes)
        elif cmd == 'doctor':
            import matplotlib, plotly
            result = {'versions': core.versions(), 'machine_reference_exists': (core.ROOT / 'references' / 'machines.json').is_file(),
                      'python': sys.executable, 'status': 'ok'}
        elif cmd == 'machines':
            data = core.machines()
            if args.id:
                profiles = data.get('profiles', data) if isinstance(data, dict) else data
                if isinstance(profiles, list):
                    result = next((p for p in profiles if p.get('id') == args.id), None)
                else:
                    result = profiles.get(args.id)
                if result is None:
                    raise ValueError(f'Unknown machine profile {args.id}')
            else:
                result = data
        elif cmd == 'inspect':
            records, failures = [], []
            for file in core.collect_paths(args.inputs, recursive=not args.no_recursive):
                try:
                    records.append(core.inspect_fcs(file, args.machine))
                except Exception as exc:
                    failures.append({'file': str(file), 'error': str(exc)})
            result = {'samples': records, 'failures': failures}
            if args.out:
                _new_file(args.out)
                core.write_json(args.out, result)
        elif cmd == 'analyze':
            result = core.run_batch(args.inputs, load_single_plan(args.plan), args.out)
        elif cmd == 'workspace-analyze':
            from workspace_batch import analyze_workspace
            result = analyze_workspace(args.workspace, args.out, args.fcs_root)
        elif cmd == 'html':
            from html_report import export_html, SHELL_TITLE
            result = export_html(args.inputs, args.out, args.plan, max_events=args.max_events,
                                 title=SHELL_TITLE if args.title is None else args.title, compensation=args.compensation, channels=args.channels,
                                 seed=args.seed, recursive=not args.no_recursive)
        elif cmd in {'shell', 'workbench'}:
            from html_report import export_shell, SHELL_TITLE
            result = export_shell(args.out, title=args.title or SHELL_TITLE, rebuild=args.rebuild)
        elif cmd == 'overlay':
            result = core.overlay(args.inputs, load_single_plan(args.plan), args.channel, args.out, args.gate, args.space, args.bins)
        elif cmd == 'threshold':
            _new_file(args.out)
            result = core.propose_threshold(args.controls, load_single_plan(args.plan), args.channel, args.gate, args.percentile, args.space)
            core.write_json(args.out, result)
        elif cmd == 'propose-gate':
            from proposals import propose_geometry
            result = propose_geometry(args.input, load_single_plan(args.plan), args.channels, args.out, args.parent, args.space, args.method, args.coverage)
        elif cmd == 'quadrants':
            from proposals import add_quadrants
            _new_file(args.out)
            result = add_quadrants(load_single_plan(args.plan), args.x, args.y, args.x_threshold, args.y_threshold, args.parent, args.space, args.prefix)
            core.write_json(args.out, result)
        elif cmd in {'sensitivity', 'explore', 'export-events'}:
            from exploration import sensitivity, explore, export_events
            if cmd == 'sensitivity':
                result = sensitivity(args.inputs, load_single_plan(args.plan), args.channel, [float(x) for x in args.thresholds.split(',')], args.out, args.gate, args.space)
            elif cmd == 'explore':
                result = explore(args.inputs, load_single_plan(args.plan), args.channels, args.out, args.gate, args.space, args.method, args.clusters, args.max_events)
            else:
                result = export_events(args.input, load_single_plan(args.plan), args.channels, args.out, args.gate, args.space)
        elif cmd == 'wsp-report':
            from wsp_outputs import workspace_report
            result = workspace_report(args.input, args.fcs_root, args.out, args.sample_ids, args.channels, args.max_plots)
        elif cmd == 'view':
            from viewer import serve
            serve(core.collect_paths(args.inputs), load_single_plan(args.plan), args.out, port=args.port, open_browser=args.open)
            return 0
        else:
            from wsp_tools import inspect_workspace, analyze_workspace, export_workspace_strategy
            if cmd == 'wsp-inspect':
                result = inspect_workspace(args.input, args.fcs_root)
                if args.out:
                    _new_file(args.out)
                    core.write_json(args.out, result)
            elif cmd == 'wsp-analyze':
                result = analyze_workspace(args.input, args.fcs_root, args.out, args.sample_ids, args.group)
            else:
                _new_file(args.out)
                result = export_workspace_strategy(args.input, args.fcs_root, args.sample_id, args.out)
        print(json.dumps(core.clean_json(result) if core is not None else result,
                         ensure_ascii=False, indent=2, allow_nan=False))
        if isinstance(result, dict) and (result.get('failure_count', 0) or result.get('failures')):
            return 2
        return 0
    except Exception as exc:
        error = {'error_type': type(exc).__name__, 'error': str(exc)}
        if args.command == 'html':
            if hasattr(exc, 'failures'):
                error['failures'] = exc.failures
            if hasattr(exc, 'warnings'):
                error['warnings'] = exc.warnings
        print(json.dumps(error, ensure_ascii=False), file=sys.stderr)
        return 1


def _new_file(path):
    p = Path(path)
    if p.exists():
        raise ValueError(f'Refusing to overwrite output: {p}')
    p.parent.mkdir(parents=True, exist_ok=True)


if __name__ == '__main__':
    raise SystemExit(main())
