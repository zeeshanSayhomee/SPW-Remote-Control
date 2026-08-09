import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import multer from 'multer';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Constants
const PORT = process.env.PORT || 5383;
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const PUBLIC_DIR = path.join(__dirname, 'public');

// Ensure directories exist
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}
if (!fs.existsSync(PUBLIC_DIR)) {
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
}

const app = express();
const httpServer = createServer(app);

// Increase timeouts for large file uploads (e.g., 12 hours)
const TWELVE_HOURS = 12 * 60 * 60 * 1000;
httpServer.timeout = TWELVE_HOURS;
httpServer.requestTimeout = TWELVE_HOURS;
httpServer.keepAliveTimeout = TWELVE_HOURS;
httpServer.headersTimeout = TWELVE_HOURS + 1000; // slightly higher than keepAliveTimeout

// CORS configuration
app.use(cors({ origin: '*' }));
app.use(express.json());
app.use(express.static(PUBLIC_DIR));

// Socket.IO configuration
const io = new Server(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  },
  maxHttpBufferSize: 100 * 1024 * 1024 // 100MB
});

// Client Manager (in-memory Map)
// UUID -> Client Object
const clients = new Map();
// Socket ID -> Dashboard connection flag
const dashboards = new Set();

// Multer configuration for 2GB file limit and disk storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const clientId = req.params.clientId;
    const clientDir = path.join(UPLOADS_DIR, clientId);
    if (!fs.existsSync(clientDir)) {
      fs.mkdirSync(clientDir, { recursive: true });
    }
    cb(null, clientDir);
  },
  filename: (req, file, cb) => {
    cb(null, file.originalname);
  }
});

const upload = multer({ 
  storage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 } // 2GB
});

// --- HTTP Routes ---

// GET / -> Serve dashboard is handled by express.static(PUBLIC_DIR)

app.post('/api/upload/:clientId', upload.single('file'), (req, res) => {
  try {
    const { clientId } = req.params;
    const file = req.file;
    const uploadType = req.body.type || 'file'; // 'screenshot' or 'file'

    if (!file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const fileInfo = {
      clientId,
      filename: file.filename,
      size: file.size,
      type: uploadType,
      mimetype: file.mimetype,
      timestamp: new Date().toISOString(),
      downloadUrl: `/api/uploads/${clientId}/${encodeURIComponent(file.filename)}`
    };

    // If it's a screenshot, emit the screenshot-specific event
    if (uploadType === 'screenshot') {
      broadcastToDashboards('command:screenshot:result', fileInfo);
    }

    // Notify dashboards about completed upload
    broadcastToDashboards('upload:complete', fileInfo);

    res.status(200).json({ message: 'File uploaded successfully', file: fileInfo });
  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ error: 'Internal server error during upload' });
  }
});

app.get('/api/files/:clientId', (req, res) => {
  try {
    const { clientId } = req.params;
    const clientDir = path.join(UPLOADS_DIR, clientId);

    if (!fs.existsSync(clientDir)) {
      return res.status(200).json([]);
    }

    const files = fs.readdirSync(clientDir);
    const fileList = files.map(filename => {
      const filePath = path.join(clientDir, filename);
      const stats = fs.statSync(filePath);
      const isScreenshot = filename.startsWith('screenshot_') && filename.endsWith('.png');
      return {
        filename,
        size: stats.size,
        type: isScreenshot ? 'screenshot' : 'file',
        timestamp: stats.mtime.toISOString(),
        downloadUrl: `/api/uploads/${clientId}/${encodeURIComponent(filename)}`
      };
    });

    res.status(200).json(fileList);
  } catch (error) {
    console.error('List files error:', error);
    res.status(500).json({ error: 'Failed to list files' });
  }
});

app.get('/api/uploads/:clientId/:filename', (req, res) => {
  try {
    const { clientId, filename } = req.params;
    
    // Security check to prevent directory traversal
    if (filename.includes('/') || filename.includes('..') || clientId.includes('/') || clientId.includes('..')) {
      return res.status(400).json({ error: 'Invalid path' });
    }

    const filePath = path.join(UPLOADS_DIR, clientId, filename);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    res.download(filePath, filename, (err) => {
      if (err) {
        console.error('File download error:', err);
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed to download file' });
        }
      }
    });
  } catch (error) {
    console.error('Download error:', error);
    res.status(500).json({ error: 'Internal server error during download' });
  }
});

app.delete('/api/files/:clientId/:filename', (req, res) => {
  try {
    const { clientId, filename } = req.params;

    // Security check to prevent directory traversal
    if (filename.includes('/') || filename.includes('..') || clientId.includes('/') || clientId.includes('..')) {
      return res.status(400).json({ error: 'Invalid path' });
    }

    const filePath = path.join(UPLOADS_DIR, clientId, filename);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    fs.unlinkSync(filePath);
    res.status(200).json({ message: 'File deleted successfully' });
  } catch (error) {
    console.error('Delete file error:', error);
    res.status(500).json({ error: 'Failed to delete file' });
  }
});


// --- Socket.IO Events ---

const broadcastToDashboards = (event, data) => {
  for (const dashboardId of dashboards) {
    io.to(dashboardId).emit(event, data);
  }
};

const sendClientsListToDashboard = (dashboardSocketId) => {
  const clientsList = Array.from(clients.values());
  io.to(dashboardSocketId).emit('clients:update', clientsList);
};

const broadcastClientsUpdate = () => {
  const clientsList = Array.from(clients.values());
  broadcastToDashboards('clients:update', clientsList);
};

io.on('connection', (socket) => {
  console.log(`New connection: ${socket.id} from ${socket.handshake.address}`);

  // -- Client Agent Events --
  
  socket.on('client:register', (data) => {
    try {
      const { clientId, hostname, os, platform } = data;
      console.log(`Client registered: ${clientId} (${hostname})`);
      
      const clientInfo = {
        id: clientId,
        hostname,
        os,
        platform,
        ip: socket.handshake.address,
        status: 'online',
        connectedAt: new Date().toISOString(),
        socketId: socket.id
      };
      
      clients.set(clientId, clientInfo);
      socket.clientId = clientId; // Map socket to client id for easy cleanup on disconnect
      
      broadcastClientsUpdate();
    } catch (error) {
      console.error('Error during client registration:', error);
    }
  });

  socket.on('command:screenshot:result', (data) => {
    broadcastToDashboards('command:screenshot:result', data);
  });

  socket.on('command:browse:result', (data) => {
    broadcastToDashboards('command:browse:result', data);
  });

  socket.on('command:download:progress', (data) => {
    broadcastToDashboards('command:download:progress', data);
  });

  socket.on('command:error', (data) => {
    broadcastToDashboards('command:error', data);
  });
  
  socket.on('upload:complete', (data) => {
    broadcastToDashboards('upload:complete', data);
  });

  // -- Dashboard Events --

  socket.on('dashboard:join', () => {
    console.log(`Dashboard joined: ${socket.id}`);
    dashboards.add(socket.id);
    sendClientsListToDashboard(socket.id);
  });

  const forwardCommandToClient = (clientId, commandEvent, commandData, dashboardSocketId) => {
    const targetClient = clients.get(clientId);
    if (!targetClient || targetClient.status !== 'online') {
      io.to(dashboardSocketId).emit('command:error', { clientId, error: 'Client not found or not connected' });
      return;
    }
    
    // Send to the specific client's socket ID
    io.to(targetClient.socketId).emit(commandEvent, commandData);
  };

  socket.on('command:screenshot', (data) => {
    const { clientId } = data;
    forwardCommandToClient(clientId, 'command:screenshot', data, socket.id);
  });

  socket.on('command:browse', (data) => {
    const { clientId } = data; // plus 'path'
    forwardCommandToClient(clientId, 'command:browse', data, socket.id);
  });

  socket.on('command:download', (data) => {
    const { clientId } = data; // plus 'path', 'isDirectory'
    forwardCommandToClient(clientId, 'command:download', data, socket.id);
  });

  // -- Disconnect Handling --
  
  socket.on('disconnect', () => {
    console.log(`Disconnected: ${socket.id}`);
    
    if (dashboards.has(socket.id)) {
      dashboards.delete(socket.id);
      console.log(`Dashboard disconnected: ${socket.id}`);
    }
    
    if (socket.clientId && clients.has(socket.clientId)) {
      console.log(`Client disconnected: ${socket.clientId}`);
      const clientInfo = clients.get(socket.clientId);
      if (clientInfo) {
        clientInfo.status = 'offline';
        clients.set(socket.clientId, clientInfo);
        broadcastClientsUpdate();
      }
    }
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Server listening on http://0.0.0.0:${PORT}`);
});
