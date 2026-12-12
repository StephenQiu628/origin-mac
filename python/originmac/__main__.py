import argparse
import json
import sys
from . import Project, ProjectError


def main():
    parser = argparse.ArgumentParser(description='Read and validate OriginMac .omac projects')
    sub = parser.add_subparsers(dest='command', required=True)
    for name in ('validate', 'inspect', 'extract'):
        command = sub.add_parser(name)
        command.add_argument('project')
        if name == 'extract':
            command.add_argument('--asset', required=True, help='stable asset ID or unique name')
            command.add_argument('--output', required=True)
            command.add_argument('--overwrite', action='store_true')
    args = parser.parse_args()
    try:
        p = Project.load(args.project)
        if args.command == 'validate':
            print(json.dumps({'valid':True, 'schemaVersion':1, 'name':p.data['name']}, ensure_ascii=False))
        elif args.command == 'extract':
            print(p.asset(args.asset).extract(args.output, overwrite=args.overwrite))
        else:
            summary = {k:p.data.get(k) for k in ('name','description','author','schemaVersion')}
            summary['workbooks'] = [dict(id=b['id'],name=b['name'],sheets=[dict(id=s['id'],name=s['name'],columns=[dict(id=c['id'],name=c['shortName'],title=c['longName'],units=c['units'],rows=len(c['values']),hasOriginal='originalValues' in c) for c in s['columns']]) for s in b['sheets']]) for b in p.data['workbooks']]
            summary['graphs'] = [dict(id=g['id'],name=g['name'],layers=len(g['layers'])) for g in p.data['graphs']]
            summary['assets'] = [{k:a[k] for k in ('id','name','mediaType','byteLength','sha256')} for a in p.data['assets']]
            print(json.dumps(summary, ensure_ascii=False, indent=2))
    except (ProjectError, OSError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
