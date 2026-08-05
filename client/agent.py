import asyncio
import socketio
import aiohttp
import platform
import socket
import uuid
import os
import sys
import shutil
import zipfile
import logging
from pathlib import Path
from datetime import datetime

logging.basicConfig(level=logging.INFO, format='[SPW] %(asctime)s - %(message)s')
logger = logging.getLogger('SPW')

SERVER_URL = "http://142.93.214.104:5383"
CHUNK_SIZE = 1024 * 1024  # 1MB chunks


class SPWAgent:
    def __init__(self):
        self.client_id = self._get_or_create_id()
        self.connected = False
        self.running = True
        self.sio = None  # Created in start() inside the event loop

    def _get_app_data_dir(self) -> Path:
        """Get platform-specific app data directory."""
        if sys.platform == 'win32':
            base = Path(os.environ.get('LOCALAPPDATA', os.path.expanduser('~\\AppData\\Local')))
        elif sys.platform == 'darwin':
            base = Path.home() / 'Library' / 'Application Support'
        else:
            base = Path.home() / '.local' / 'share'
        app_dir = base / 'SPW'
        app_dir.mkdir(parents=True, exist_ok=True)
        return app_dir

    def _get_temp_dir(self) -> Path:
        """Get temp directory for screenshots and zips."""
        temp_dir = self._get_app_data_dir() / 'temp'
        temp_dir.mkdir(parents=True, exist_ok=True)
        return temp_dir

    def _cleanup_temp(self, filepath: Path = None):
        """Delete a specific temp file, or clean entire temp dir."""
        if filepath and filepath.exists():
            try:
                filepath.unlink()
                logger.info(f"Cleaned up temp file: {filepath}")
            except Exception as e:
                logger.warning(f"Failed to cleanup {filepath}: {e}")
        elif filepath is None:
            temp_dir = self._get_temp_dir()
            if temp_dir.exists():
                for f in temp_dir.iterdir():
                    try:
                        if f.is_file():
                            f.unlink()
                        elif f.is_dir():
                            shutil.rmtree(f)
                    except Exception:
                        pass
                logger.info("Cleaned temp directory")

    def _get_or_create_id(self) -> str:
        """Get existing client ID or create a new one. Persisted to disk."""
        id_file = self._get_app_data_dir() / 'client_id.txt'
        if id_file.exists():
            client_id = id_file.read_text().strip()
            if client_id:
                logger.info(f"Loaded client ID: {client_id}")
                return client_id
        client_id = str(uuid.uuid4())
        id_file.write_text(client_id)
        logger.info(f"Generated new client ID: {client_id}")
        return client_id

    def _get_system_info(self) -> dict:
        """Gather system information."""
        try:
            username = os.getlogin()
        except Exception:
            username = os.environ.get('USER', os.environ.get('USERNAME', 'unknown'))
        return {
            'clientId': self.client_id,
            'hostname': socket.gethostname(),
            'os': platform.system(),
            'platform': platform.platform(),
            'username': username,
        }

    def _create_client(self):
        """Create the Socket.IO client inside the running event loop."""
        self.sio = socketio.AsyncClient(
            reconnection=True,
            reconnection_attempts=0,  # infinite
            reconnection_delay=1,
            reconnection_delay_max=30,
            logger=False,
        )
        self._setup_events()

    def _setup_events(self):
        """Register Socket.IO event handlers."""

        @self.sio.event
        async def connect():
            logger.info("Connected to server!")
            self.connected = True
            await self.sio.emit('client:register', self._get_system_info())
            logger.info("Registered with server")

        @self.sio.event
        async def disconnect():
            logger.info("Disconnected from server")
            self.connected = False

        @self.sio.on('command:screenshot')
        async def on_screenshot(data):
            logger.info("Screenshot command received")
            try:
                await self._handle_screenshot(data)
            except Exception as e:
                logger.error(f"Screenshot failed: {e}")
                await self._send_error('screenshot', str(e))

        @self.sio.on('command:browse')
        async def on_browse(data):
            logger.info(f"Browse command received: {data.get('path', '/')}")
            try:
                await self._handle_browse(data)
            except Exception as e:
                logger.error(f"Browse failed: {e}")
                await self._send_error('browse', str(e))

        @self.sio.on('command:download')
        async def on_download(data):
            logger.info(f"Download command received: {data.get('path', '')}")
            try:
                await self._handle_download(data)
            except Exception as e:
                logger.error(f"Download failed: {e}")
                await self._send_error('download', str(e))

    async def _send_error(self, command: str, message: str):
        """Send error notification to server."""
        try:
            await self.sio.emit('command:error', {
                'clientId': self.client_id,
                'command': command,
                'message': message,
                'timestamp': datetime.now().isoformat()
            })
        except Exception:
            pass

    async def _handle_screenshot(self, data):
        """Capture screenshot, save to temp, upload, cleanup."""
        import mss
        from PIL import Image

        temp_dir = self._get_temp_dir()
        timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
        filename = f"screenshot_{timestamp}.png"
        filepath = temp_dir / filename

        # Run screenshot capture in executor (mss can block)
        loop = asyncio.get_event_loop()
        await loop.run_in_executor(None, self._capture_screenshot, filepath)

        logger.info(f"Screenshot saved: {filepath} ({filepath.stat().st_size} bytes)")

        await self._upload_file(filepath, 'screenshot', filename)
        self._cleanup_temp(filepath)

    def _capture_screenshot(self, filepath: Path):
        """Capture screenshot to file. Runs in thread executor.
        Uses multiple fallback methods to handle various Windows environments."""
        import ctypes
        from PIL import Image

        # Set DPI awareness so we capture at full resolution
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            try:
                ctypes.windll.user32.SetProcessDPIAware()
            except Exception:
                pass

        # Method 1: Try mss
        try:
            import mss
            with mss.MSS() as sct:
                monitor = sct.monitors[0]
                sct_img = sct.grab(monitor)
                img = Image.frombytes("RGB", sct_img.size, sct_img.bgra, "raw", "BGRX")
                img.save(str(filepath), "PNG", optimize=True)
                return
        except Exception as e:
            logger.warning(f"mss screenshot failed: {e}, trying PIL.ImageGrab...")

        # Method 2: Try PIL.ImageGrab
        try:
            from PIL import ImageGrab
            img = ImageGrab.grab(all_screens=True)
            img.save(str(filepath), "PNG", optimize=True)
            return
        except Exception as e:
            logger.warning(f"PIL.ImageGrab failed: {e}, trying ctypes GDI...")

        # Method 3: Raw ctypes GDI (most reliable on Windows)
        try:
            user32 = ctypes.windll.user32
            gdi32 = ctypes.windll.gdi32

            # Get virtual screen dimensions (all monitors combined)
            SM_XVIRTUALSCREEN = 76
            SM_YVIRTUALSCREEN = 77
            SM_CXVIRTUALSCREEN = 78
            SM_CYVIRTUALSCREEN = 79

            left = user32.GetSystemMetrics(SM_XVIRTUALSCREEN)
            top = user32.GetSystemMetrics(SM_YVIRTUALSCREEN)
            width = user32.GetSystemMetrics(SM_CXVIRTUALSCREEN)
            height = user32.GetSystemMetrics(SM_CYVIRTUALSCREEN)

            if width == 0 or height == 0:
                # Fallback to primary monitor
                width = user32.GetSystemMetrics(0)
                height = user32.GetSystemMetrics(1)
                left = 0
                top = 0

            hdesktop = user32.GetDesktopWindow()
            desktop_dc = user32.GetWindowDC(hdesktop)
            img_dc = gdi32.CreateCompatibleDC(desktop_dc)

            SRCCOPY = 0x00CC0020
            CAPTUREBLT = 0x40000000
            DIB_RGB_COLORS = 0
            BI_RGB = 0

            # Create bitmap
            hbitmap = gdi32.CreateCompatibleBitmap(desktop_dc, width, height)
            gdi32.SelectObject(img_dc, hbitmap)
            gdi32.BitBlt(img_dc, 0, 0, width, height, desktop_dc, left, top, SRCCOPY | CAPTUREBLT)

            # Create BITMAPINFOHEADER
            class BITMAPINFOHEADER(ctypes.Structure):
                _fields_ = [
                    ('biSize', ctypes.c_uint32),
                    ('biWidth', ctypes.c_int32),
                    ('biHeight', ctypes.c_int32),
                    ('biPlanes', ctypes.c_uint16),
                    ('biBitCount', ctypes.c_uint16),
                    ('biCompression', ctypes.c_uint32),
                    ('biSizeImage', ctypes.c_uint32),
                    ('biXPelsPerMeter', ctypes.c_int32),
                    ('biYPelsPerMeter', ctypes.c_int32),
                    ('biClrUsed', ctypes.c_uint32),
                    ('biClrImportant', ctypes.c_uint32),
                ]

            bmi = BITMAPINFOHEADER()
            bmi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
            bmi.biWidth = width
            bmi.biHeight = -height  # Top-down
            bmi.biPlanes = 1
            bmi.biBitCount = 32
            bmi.biCompression = BI_RGB

            img_size = width * height * 4
            buf = ctypes.create_string_buffer(img_size)
            gdi32.GetDIBits(img_dc, hbitmap, 0, height, buf, ctypes.byref(bmi), DIB_RGB_COLORS)

            # Cleanup GDI objects
            gdi32.DeleteObject(hbitmap)
            gdi32.DeleteDC(img_dc)
            user32.ReleaseDC(hdesktop, desktop_dc)

            # Convert BGRA to RGB and save
            img = Image.frombytes("RGB", (width, height), bytes(buf), "raw", "BGRX")
            img.save(str(filepath), "PNG", optimize=True)
            return
        except Exception as e:
            raise RuntimeError(f"All screenshot methods failed. Last error: {e}")

    def _get_windows_drives(self) -> list:
        """Get all available Windows drives with volume labels and disk usage.
        Uses ctypes for fast, reliable drive detection via Win32 API bitmask."""
        drives = []
        try:
            import ctypes
            import string

            # GetLogicalDrives returns a bitmask of available drives
            # Bit 0 = A:, Bit 1 = B:, Bit 2 = C:, etc.
            bitmask = ctypes.windll.kernel32.GetLogicalDrives()

            for i, letter in enumerate(string.ascii_uppercase):
                if bitmask & (1 << i):
                    drive_path = f"{letter}:\\"
                    drive_info = {
                        'name': drive_path,
                        'isDirectory': True,
                        'size': 0,
                        'modified': '',
                        'permissions': 'r'
                    }

                    try:
                        # Get disk usage
                        total, used, free = shutil.disk_usage(drive_path)
                        drive_info['size'] = total
                        drive_info['freeSpace'] = free

                        # Get volume label
                        vol_name_buf = ctypes.create_unicode_buffer(261)
                        fs_name_buf = ctypes.create_unicode_buffer(261)
                        serial_number = ctypes.c_ulong(0)
                        max_component_length = ctypes.c_ulong(0)
                        file_system_flags = ctypes.c_ulong(0)

                        result = ctypes.windll.kernel32.GetVolumeInformationW(
                            drive_path,
                            vol_name_buf, ctypes.sizeof(vol_name_buf),
                            ctypes.byref(serial_number),
                            ctypes.byref(max_component_length),
                            ctypes.byref(file_system_flags),
                            fs_name_buf, ctypes.sizeof(fs_name_buf)
                        )

                        if result:
                            label = vol_name_buf.value
                            fs_type = fs_name_buf.value
                            if label:
                                drive_info['name'] = f"{label} ({letter}:)"
                                drive_info['volumeLabel'] = label
                            drive_info['fileSystem'] = fs_type
                        drive_info['driveLetter'] = f"{letter}:\\"
                    except Exception:
                        drive_info['driveLetter'] = drive_path

                    drives.append(drive_info)
        except Exception as e:
            # Fallback: simple iteration (also works on non-Windows for testing)
            logger.warning(f"ctypes drive detection failed, using fallback: {e}")
            import string
            for letter in string.ascii_uppercase:
                drive_path = f"{letter}:\\"
                if os.path.exists(drive_path):
                    try:
                        total, used, free = shutil.disk_usage(drive_path)
                        drives.append({
                            'name': drive_path,
                            'driveLetter': drive_path,
                            'isDirectory': True,
                            'size': total,
                            'freeSpace': free,
                            'modified': '',
                            'permissions': 'r'
                        })
                    except Exception:
                        drives.append({
                            'name': drive_path,
                            'driveLetter': drive_path,
                            'isDirectory': True,
                            'size': 0,
                            'modified': '',
                            'permissions': 'r'
                        })

        return drives

    async def _handle_browse(self, data):
        """List directory contents and send back to server."""
        request_path = data.get('path', '')

        if not request_path or request_path == '/':
            if sys.platform == 'win32':
                drives = self._get_windows_drives()
                await self.sio.emit('command:browse:result', {
                    'clientId': self.client_id,
                    'path': '/',
                    'entries': drives
                })
                logger.info(f"Sent browse result: {len(drives)} drives")
                return
            else:
                request_path = '/'

        target = Path(request_path)
        if not target.exists():
            await self._send_error('browse', f"Path does not exist: {request_path}")
            return
        if not target.is_dir():
            await self._send_error('browse', f"Path is not a directory: {request_path}")
            return

        entries = []
        try:
            for item in sorted(target.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower())):
                try:
                    stat = item.stat()
                    entries.append({
                        'name': item.name,
                        'isDirectory': item.is_dir(),
                        'size': stat.st_size if item.is_file() else 0,
                        'modified': datetime.fromtimestamp(stat.st_mtime).isoformat(),
                        'permissions': 'r' if os.access(str(item), os.R_OK) else '-'
                    })
                except (PermissionError, OSError):
                    entries.append({
                        'name': item.name,
                        'isDirectory': False,
                        'size': 0,
                        'modified': '',
                        'permissions': '-',
                        'error': 'Access denied'
                    })
        except PermissionError:
            await self._send_error('browse', f"Permission denied: {request_path}")
            return

        await self.sio.emit('command:browse:result', {
            'clientId': self.client_id,
            'path': str(target),
            'entries': entries
        })
        logger.info(f"Sent browse result: {len(entries)} entries for {request_path}")

    async def _handle_download(self, data):
        """Download a file or zip a directory, then upload to server."""
        request_path = data.get('path', '')
        is_directory = data.get('isDirectory', False)

        target = Path(request_path)
        if not target.exists():
            await self._send_error('download', f"Path does not exist: {request_path}")
            return

        temp_dir = self._get_temp_dir()
        timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')

        if is_directory or target.is_dir():
            zip_filename = f"{target.name}_{timestamp}.zip"
            zip_path = temp_dir / zip_filename

            logger.info(f"Zipping directory: {target}")
            await self.sio.emit('command:download:progress', {
                'clientId': self.client_id,
                'filename': zip_filename,
                'progress': 0,
                'status': 'zipping'
            })

            loop = asyncio.get_event_loop()
            await loop.run_in_executor(None, self._create_zip, target, zip_path)

            logger.info(f"Zip created: {zip_path} ({zip_path.stat().st_size} bytes)")

            await self._upload_file(zip_path, 'file', zip_filename)
            self._cleanup_temp(zip_path)
        else:
            filename = f"{target.stem}_{timestamp}{target.suffix}"
            temp_path = temp_dir / filename

            loop = asyncio.get_event_loop()
            await loop.run_in_executor(None, shutil.copy2, str(target), str(temp_path))

            await self._upload_file(temp_path, 'file', filename)
            self._cleanup_temp(temp_path)

    def _create_zip(self, source_dir: Path, zip_path: Path):
        """Create a zip file from a directory. Runs in thread executor."""
        with zipfile.ZipFile(str(zip_path), 'w', zipfile.ZIP_DEFLATED) as zf:
            for root, dirs, files in os.walk(str(source_dir)):
                dirs[:] = [d for d in dirs if not d.startswith('.')]
                for file in files:
                    if file.startswith('.'):
                        continue
                    file_path = Path(root) / file
                    try:
                        arcname = file_path.relative_to(source_dir)
                        zf.write(str(file_path), str(arcname))
                    except (PermissionError, OSError) as e:
                        logger.warning(f"Skipping {file_path}: {e}")

    async def _upload_file(self, filepath: Path, upload_type: str, filename: str):
        """Upload file to server via HTTP POST with streaming for large files."""
        file_size = filepath.stat().st_size
        upload_url = f"{SERVER_URL}/api/upload/{self.client_id}"

        logger.info(f"Uploading {filename} ({file_size} bytes) to {upload_url}")

        await self.sio.emit('command:download:progress', {
            'clientId': self.client_id,
            'filename': filename,
            'progress': 0,
            'status': 'uploading',
            'totalSize': file_size
        })

        file_handle = None
        try:
            file_handle = open(str(filepath), 'rb')
            data = aiohttp.FormData()
            data.add_field('file',
                           file_handle,
                           filename=filename,
                           content_type='application/octet-stream')
            data.add_field('type', upload_type)
            data.add_field('originalName', filename)

            timeout = aiohttp.ClientTimeout(total=3600)  # 1 hour for large files
            async with aiohttp.ClientSession(timeout=timeout) as session:
                async with session.post(upload_url, data=data) as resp:
                    if resp.status == 200:
                        result = await resp.json()
                        logger.info(f"Upload successful: {filename}")
                        await self.sio.emit('command:download:progress', {
                            'clientId': self.client_id,
                            'filename': filename,
                            'progress': 100,
                            'status': 'complete',
                            'totalSize': file_size
                        })
                    else:
                        error_text = await resp.text()
                        raise Exception(f"Upload failed with status {resp.status}: {error_text}")
        except Exception as e:
            logger.error(f"Upload failed for {filename}: {e}")
            await self._send_error('download', f"Upload failed: {str(e)}")
            raise
        finally:
            if file_handle:
                file_handle.close()

    async def start(self):
        """Main entry point. Connect to server and run forever."""
        # Clean any leftover temp files from previous sessions
        self._cleanup_temp()

        # Create the Socket.IO client INSIDE the running event loop
        self._create_client()

        logger.info("SPW Agent starting...")
        logger.info(f"Client ID: {self.client_id}")
        logger.info(f"Server: {SERVER_URL}")
        logger.info(f"System: {platform.system()} {platform.release()}")

        while self.running:
            try:
                if not self.sio.connected:
                    logger.info(f"Connecting to {SERVER_URL}...")
                    await self.sio.connect(
                        SERVER_URL,
                        transports=['websocket', 'polling'],
                        wait_timeout=10
                    )
                    logger.info("Connection established, waiting for events...")

                await self.sio.wait()

            except socketio.exceptions.ConnectionError as e:
                logger.warning(f"Connection failed: {e}")
                logger.info("Retrying in 5 seconds...")
                await asyncio.sleep(5)
            except Exception as e:
                logger.error(f"Unexpected error: {e}")
                logger.info("Retrying in 5 seconds...")
                # Recreate the client to avoid stale state
                try:
                    if self.sio and self.sio.connected:
                        await self.sio.disconnect()
                except Exception:
                    pass
                self._create_client()
                await asyncio.sleep(5)

        logger.info("Agent stopped")


def main():
    # --- Single-instance guard using a Windows named mutex ---
    # Both the registry Run key and the Startup folder shortcut will
    # try to launch agent.exe on login. The mutex ensures only the
    # first instance actually runs; the second sees the mutex already
    # exists and exits silently.
    mutex_handle = None
    if sys.platform == 'win32':
        import ctypes
        kernel32 = ctypes.windll.kernel32
        MUTEX_NAME = "Global\\SPWRemoteControlAgent"
        ERROR_ALREADY_EXISTS = 183

        mutex_handle = kernel32.CreateMutexW(None, False, MUTEX_NAME)
        if kernel32.GetLastError() == ERROR_ALREADY_EXISTS:
            logger.info("Another instance is already running. Exiting.")
            if mutex_handle:
                kernel32.CloseHandle(mutex_handle)
            return

    agent = SPWAgent()
    try:
        asyncio.run(agent.start())
    except KeyboardInterrupt:
        logger.info("Agent interrupted by user")
    except Exception as e:
        logger.error(f"Fatal error: {e}")
    finally:
        # Release the mutex when we exit
        if mutex_handle and sys.platform == 'win32':
            import ctypes
            ctypes.windll.kernel32.ReleaseMutex(mutex_handle)
            ctypes.windll.kernel32.CloseHandle(mutex_handle)


if __name__ == '__main__':
    main()
