"""build_all -- regenerate every RugRush art asset into ../assets/art, then run the checks.

    python3 build_all.py

Needs the claude-drawing skill library (numpy + Pillow); set CLAUDE_DRAWING_LIB if it is not in
~/.claude/skills/claude-drawing/lib.
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
for script in ('gen_icons.py', 'gen_frames.py', 'gen_modals.py', 'gen_fx.py', 'gen_contact_sheet.py', 'check_assets.py'):
    print('==', script)
    subprocess.run([sys.executable, os.path.join(HERE, script)], cwd=HERE, check=True)
