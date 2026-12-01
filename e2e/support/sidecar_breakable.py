"""Start the app's sidecar with a hook that makes its approval store unreadable while the file named by $PENDING_BREAK_FILE exists.

This is how the pending-decisions run simulates "the approvals cannot be read" against a real sidecar: the agentic-os tests do it in
process (they replace the store's `list`), and a separate process needs the same switch. Nothing else is changed, and a missing or unset
file leaves the sidecar exactly as it is.

    AGENTIC_OS_SRC=<an agentic-os checkout> python sidecar_breakable.py serve --exit-on-stdin-eof
"""
import os
import runpy
import sys

src = os.environ["AGENTIC_OS_SRC"]
sys.path.insert(0, src)
from agentic_os.governed_writes.service import GovernedWrites  # noqa: E402

_real = GovernedWrites.list


def _list(self, *a, **k):
    flag = os.environ.get("PENDING_BREAK_FILE", "")
    if flag and os.path.exists(flag):
        raise OSError("disk went away")
    return _real(self, *a, **k)


GovernedWrites.list = _list
sys.argv[0] = os.path.join(src, "packaging", "sidecar_main.py")
runpy.run_path(sys.argv[0], run_name="__main__")
