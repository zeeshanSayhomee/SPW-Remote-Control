# SPW Remote PC Control

A powerful, modern, and lightweight remote PC management tool built with Node.js and Python. It features a stunning web-based dashboard that allows you to monitor and control machines anywhere in the world.

![SPW Dashboard](https://img.shields.io/badge/Status-Active-success)
![Node.js](https://img.shields.io/badge/Node.js-Backend-339933)
![Python](https://img.shields.io/badge/Python-Client-3776AB)

## Features
- **Real-time Monitoring**: See all connected clients in real-time with online/offline indicators.
- **Screenshot Capture**: Take high-quality screenshots on demand.
- **Remote File Browser**: Navigate the file system of connected machines remotely.
- **Rich Windows Drive Support**: Native-level detection of Windows drives (C:, D:) with volume names and free space limits.
- **File Downloads**: Download files directly to your machine. Folders are automatically zipped on the fly before downloading.
- **Large File Support**: Memory-efficient chunked uploading handles files of any size over HTTP (circumventing WebSocket limits).
- **Persistent Agents**: The client agent auto-reconnects on failure and maintains a persistent identity across restarts.

---

## 1. Starting the Server (Dashboard & API)

The server acts as the command center. It hosts the Dashboard UI and manages all incoming connections from your clients.

### Prerequisites
- [Node.js](https://nodejs.org/) installed on your machine or VPS.

### Installation
```bash
cd server
npm install
```

### Running Locally
```bash
node server.js
```
The dashboard will be available at: **http://localhost:5383**

### Running in Production (VPS)
For production deployments, it is highly recommended to use `pm2` so the server stays alive after you close your terminal.
```bash
# Install PM2 globally
npm install -g pm2

# Start the server with a designated name
pm2 start server.js --name "spw-server"

# (Optional) Run on a specific port
PORT=8080 pm2 start server.js --name "spw-server"
```

---

## 2. Starting the Client Agent

The client agent is a lightweight Python script that runs on the target machine (Windows, macOS, or Linux) and connects back to the server.

### Prerequisites
- [Python 3.8+](https://www.python.org/) installed on the target machine.

### Installation
```bash
cd client
pip install -r requirements.txt
```

### Configuration
Before running the agent on a remote machine, you **must** update the `SERVER_URL` inside `agent.py` to point to your live server IP or domain:
```python
# Open agent.py and edit line 18:
SERVER_URL = "http://YOUR_VPS_IP:5383"
```

### Running the Agent
```bash
python agent.py
```
*(As soon as it runs, it will silently appear in your Dashboard's sidebar!)*

### Creating a Standalone Executable (Windows)
If you want to run the client on a Windows machine without requiring Python to be installed, you can compile it into a single `.exe` file.

1. Install PyInstaller:
   ```bash
   pip install pyinstaller
   ```
2. Compile the script (hides the console window):
   ```bash
   pyinstaller --onefile --noconsole agent.py
   ```
3. You will find the compiled `agent.exe` inside the `dist/` folder. You can now copy this file to any Windows machine and double-click it to run it invisibly.

---

## Architecture
- **WebSockets (`Socket.IO`)**: Used for real-time signaling, command dispatching (e.g., "take screenshot"), and file browsing.
- **HTTP POST (`multer`)**: Used specifically for file transfers to ensure large files (like big ZIP directories) don't crash the WebSocket event loop buffer.

All temporary files (screenshots, zip archives) are securely generated inside the OS AppData folder and wiped immediately after upload.
