@echo off
setlocal
pushd "%~dp0" || exit /b 1

if exist ".tex-tools\TinyTeX\bin\windows\latexmk.exe" (
  set "PATH=%CD%\.tex-tools\TinyTeX\bin\windows;%PATH%"
)
where latexmk >nul 2>&1
if errorlevel 1 (
  >&2 echo latexmk was not found. Install TinyTeX or TeX Live with XeLaTeX and latexmk.
  popd
  exit /b 1
)

latexmk -xelatex -interaction=nonstopmode -halt-on-error -file-line-error -synctex=1 -outdir=build main.tex
set "build_status=%ERRORLEVEL%"
popd
exit /b %build_status%
