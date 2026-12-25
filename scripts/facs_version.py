"""Single source of truth for the skill version.

Stdlib-only so that the data-free workbench path (`facs.py shell`) can read it
without importing numpy/flowkit. Keep SKILL.md, README.md and this constant in
step when releasing.
"""

VERSION = '1.37.0'
