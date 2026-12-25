import unittest
from unittest.mock import MagicMock
from desktop import validate, profile_config, request, WIDTH, HEIGHT

class DesktopContract(unittest.TestCase):
    def test_geometry_and_keys(self):
        for op in ({"action":"frame"},{"action":"click","x":WIDTH-1,"y":HEIGHT-1},{"action":"key","key":"save"},{"action":"type","text":"hello 我"}):
            self.assertEqual(op,validate(op))
        for op in ({"action":"run"},{"action":"click","x":960,"y":0},{"action":"click","x":True,"y":0},
                   {"action":"type","text":"\0"},{"action":"key","key":"powershell"},{"action":"frame","world":"other"}):
            with self.assertRaises(ValueError): validate(op)

    def test_windows_has_native_root_and_fixed_memory(self):
        m=MagicMock();img,argv,root,mib=profile_config(m,"windows-desktop")
        m.Image.from_name.assert_called_once_with("modal/base/windows-server:2026-12-17")
        self.assertEqual(root,r"C:\workspace");self.assertEqual(mib,2048);self.assertEqual(argv[0],"powershell.exe")
        with self.assertRaises(ValueError):profile_config(m,"fake")

    def test_desktop_request_rejects_headless(self):
        ws=MagicMock();ws.profile="linux-cli"
        with self.assertRaises(ValueError):request(ws,{"action":"frame"})
        ws._sb.exec.assert_not_called()
