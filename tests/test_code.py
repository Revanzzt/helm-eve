"""Static checks (tools/check_code.py): no global name clashes between js/ files, every js/ file loaded,
and nothing name-like put into the page with innerHTML without esc()."""
import subprocess, sys

from conftest import ROOT


def test_static_checks():
    r = subprocess.run([sys.executable, str(ROOT / "tools" / "check_code.py")], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout
