"""Exercise bridge pipe ordering with a real child and a deterministic expired deadline."""

import sys
import unittest
from unittest.mock import patch

from openasrinput.adapters.windows import WindowsBridge
from openasrinput.domain.bridge import CursorFrame


class LateReplyTests(unittest.TestCase):
    def setUp(self):
        peer = r"""
import sys
print("0\tHELLO\tOpenASRInput.Bridge\t1")
commits = 0
for line in sys.stdin:
    serial, verb, *_ = line.strip().split("\t")
    answer = "1"
    if verb == "HOTKEYS":
        answer = "shift-space,alt-x"
    if verb in ("CONTEXT_STATUS", "COMMIT", "VALID", "SHOW"):
        # The event consumes the rest of the simulated time budget.
        print("0\tEVENT\tpause")
        if verb in ("COMMIT", "SHOW"):
            commits += 1
        answer = "accepted"
    if verb == "CLEAR":
        answer = "cleared"
    if verb == "COUNT":
        answer = str(commits)
    print(serial + "\tOK\t" + answer)
"""
        self.bridge = WindowsBridge([sys.executable, "-u", "-c", peer])
        self.addCleanup(self.bridge.close)

    def expire(self):
        return patch("openasrinput.adapters.windows.time.monotonic", side_effect=[0, 0, 10])

    def test_late_diagnostic_reply_during_poll_is_not_an_event(self):
        with self.expire():
            self.assertEqual(self.bridge.context_status(), {})
        # Wait for the real reader without racing the nonblocking event poll.
        with self.bridge.lines.not_empty:
            self.assertTrue(self.bridge.lines.not_empty.wait_for(lambda: self.bridge.lines.queue, 2))
        self.assertEqual(self.bridge.poll_events(), ["pause"])
        self.assertEqual(self.bridge.begin_context().lease_id, "1")

    def test_timed_out_write_cannot_ack_next_request_or_replay(self):
        lease = self.bridge.begin_context()
        with self.expire():
            self.assertEqual(self.bridge.submit(lease, "commit-1", "中文"), "unknown")
        self.assertEqual(self.bridge.submit(lease, "commit-1", "中文"), "stale")
        self.assertFalse(self.bridge.valid(lease))
        self.assertEqual(self.bridge.request("COUNT"), "1")
        self.assertEqual(self.bridge.poll_events(), ["pause"])

    def test_timed_out_validation_revokes_the_target_without_stopping_the_app(self):
        lease = self.bridge.begin_context()
        with self.expire():
            self.assertFalse(self.bridge.valid(lease))
        self.assertEqual(self.bridge.request("COUNT"), "0")
        self.assertEqual(self.bridge.poll_events(), ["pause"])

    def test_timed_out_preview_blocks_revisions_and_final_but_allows_cleanup(self):
        lease = self.bridge.begin_context()
        frame = CursorFrame("listening", "初稿", "", "both")
        with self.expire():
            self.assertEqual(self.bridge.show_cursor(lease, 1, frame), "unknown")
        self.assertFalse(self.bridge.valid(lease))
        self.assertEqual(self.bridge.show_cursor(lease, 2, frame), "stale")
        self.assertEqual(self.bridge.submit(lease, "commit-1", "定稿"), "stale")
        self.assertEqual(self.bridge.clear_cursor(lease), "cleared")
        self.assertEqual(self.bridge.request("COUNT"), "1")
        self.assertEqual(self.bridge.poll_events(), ["pause"])
