"""Compile chosen figure files on their own pages and render PNG previews.

usage: python preview.py OUTDIR fig1.tex [fig2.tex ...]
Each figure file is \\input inside a figure-free page that uses the report's
preamble, so fonts and colours match the report.
"""
import sys, os, subprocess, shutil
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))


def main(out, figs, dpi=110):
    os.makedirs(out, exist_ok=True)
    body = []
    for f in figs:
        p = os.path.abspath(f).replace('\\', '/')
        body.append(r'\noindent\begin{minipage}{\textwidth}\centering\input{' + p + r'}\end{minipage}\clearpage')
    doc = (r'\documentclass[11pt,a4paper,oneside]{report}' '\n'
           r'\input{metadata}\input{report-style}' '\n'
           r'\input{figures/design/class-styles}\input{figures/design/erd-styles}\input{figures/design/uml-styles}\input{figures/design/wireframe-styles}\input{figures/design/pattern-styles}\input{figures/design/screenflow-styles}\usetikzlibrary{calc}\providecommand{\figref}[1]{}' '\n'
           r'\pagestyle{empty}\begin{document}' + '\n'.join(body) + r'\end{document}')
    tex = os.path.join(out, 'preview.tex')
    open(tex, 'w', encoding='utf-8').write(doc)
    env = dict(os.environ)
    env['PATH'] = os.path.join(ROOT, '.tex-tools', 'TinyTeX', 'bin', 'windows') + os.pathsep + env['PATH']
    r = subprocess.run([os.path.join(ROOT, '.tex-tools', 'TinyTeX', 'bin', 'windows', 'xelatex.exe'), '-interaction=nonstopmode', '-halt-on-error', '-output-directory', out.replace(os.sep, '/'), tex.replace(os.sep, '/')],
                       cwd=ROOT, env=env, capture_output=True, text=True, encoding='utf-8', errors='replace')
    lp = os.path.join(out, 'preview.log')
    if not os.path.exists(lp):
        print(r.stdout[-3000:], r.stderr[-2000:]); sys.exit(1)
    log = open(lp, encoding='utf-8', errors='replace').read()
    if r.returncode:
        i = log.find('\n!')
        print(log[i:i + 1500] if i >= 0 else r.stdout[-2000:])
        sys.exit(1)
    for line in log.splitlines():
        if 'Overfull' in line or 'Missing character' in line:
            print(line)
    import fitz
    doc = fitz.open(os.path.join(out, 'preview.pdf'))
    for i, page in enumerate(doc):
        page.get_pixmap(dpi=dpi).save(os.path.join(out, f'page{i + 1}.png'))
    print('pages', len(doc))


if __name__ == '__main__':
    args = sys.argv[1:]
    dpi = 110
    if args and args[0].startswith('--dpi='):
        dpi = int(args.pop(0)[6:])
    main(args[0], args[1:], dpi)
