import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('dev', Path(__file__).resolve().parents[1] / 'dev.py')
dev = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dev)


class LauncherTest(unittest.TestCase):
    def test_occupied_port_fails_before_install(self):
        with patch.object(dev, 'check_ports', side_effect=RuntimeError('port in use')), patch.object(dev, 'run') as run:
            with self.assertRaisesRegex(RuntimeError, 'port in use'):
                dev.main()
            run.assert_not_called()

    def test_port_error_has_recovery_instructions(self):
        with patch.object(dev.socket, 'socket') as socket_mock:
            socket_mock.return_value.__enter__.return_value.connect_ex.return_value = 0
            with self.assertRaisesRegex(RuntimeError, 'Ctrl.C.*taskkill'):
                dev.check_ports()

    def test_windows_stops_process_tree(self):
        child = Mock(pid=123)
        child.poll.return_value = None
        with patch.object(dev.os, 'name', 'nt'), patch.object(dev.subprocess, 'run') as run:
            dev.stop_child(child)
            self.assertEqual(run.call_args.args[0], ['taskkill', '/PID', '123', '/T', '/F'])
            child.wait.assert_called_once_with(timeout=10)

    def test_posix_uses_process_group(self):
        child = Mock(pid=123)
        with patch.object(dev.os, 'name', 'posix'), patch.object(dev.os, 'killpg', create=True) as killpg:
            dev.stop_child(child)
            killpg.assert_called_once_with(123, dev.signal.SIGTERM)


if __name__ == '__main__':
    unittest.main()
