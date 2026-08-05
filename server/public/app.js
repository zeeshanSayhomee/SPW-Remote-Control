const socket = io();

// State
let selectedClientId = null;
let currentPath = '';
let clients = [];
let screenshotHistory = {};
let activityLog = {};
let selectedFiles = new Set();

// DOM Elements
const clientListEl = document.getElementById('client-list');
const clientCountEl = document.getElementById('client-count');
const noSelectionEl = document.getElementById('no-selection');
const clientPanelEl = document.getElementById('client-panel');
const clientHeaderEl = document.getElementById('client-header');
const toastContainer = document.getElementById('toast-container');

// Tabs
const tabs = document.querySelectorAll('.tab');
const tabContents = document.querySelectorAll('.tab-content');

// Screenshots
const btnScreenshot = document.getElementById('btn-screenshot');
const screenshotLatest = document.getElementById('screenshot-latest');
const screenshotGrid = document.getElementById('screenshot-grid');

// Files
const fileList = document.getElementById('file-list');
const breadcrumbsEl = document.getElementById('breadcrumbs');
const btnDownload = document.getElementById('btn-download');

// Activity
const activityLogEl = document.getElementById('activity-log');

// Initialization
socket.on('connect', () => {
  socket.emit('dashboard:join');
  showToast('Connected to server', 'success');
});

socket.on('disconnect', () => {
  showToast('Disconnected from server', 'error');
});

// Event Listeners
tabs.forEach(tab => {
  tab.addEventListener('click', () => {
    tabs.forEach(t => t.classList.remove('active'));
    tabContents.forEach(c => {
      c.style.display = 'none';
      c.classList.remove('active');
    });
    
    tab.classList.add('active');
    const content = document.getElementById(`tab-${tab.dataset.tab}`);
    content.style.display = 'block';
    content.classList.add('active');
  });
});

btnScreenshot.addEventListener('click', takeScreenshot);
btnDownload.addEventListener('click', () => {
  selectedFiles.forEach(filePath => {
    // Determine if it's a directory from the currently rendered file list rows
    const row = document.querySelector(`tr[data-path="${CSS.escape(filePath)}"]`);
    const isDir = row ? row.classList.contains('folder') : false;
    downloadItem(filePath, isDir);
  });
});

// Socket Events
socket.on('clients:update', (updatedClients) => {
  clients = updatedClients;
  // Server uses status: 'online' / 'offline'
  clientCountEl.textContent = clients.filter(c => c.status === 'online').length;
  renderClientList();
  
  if (selectedClientId) {
    const selected = clients.find(c => c.id === selectedClientId);
    if (selected) {
      updateClientHeader(selected);
    }
  }
});

socket.on('command:screenshot:result', (data) => {
  const { clientId, filename, downloadUrl, timestamp } = data;
  if (!screenshotHistory[clientId]) screenshotHistory[clientId] = [];
  
  const shot = { filename, downloadUrl, timestamp };
  screenshotHistory[clientId].unshift(shot);
  
  addActivity(`Screenshot captured: ${filename}`, 'success', clientId);
  showToast('Screenshot captured!', 'success');
  
  if (clientId === selectedClientId) {
    renderScreenshots(clientId);
    resetScreenshotButton();
  }
});

socket.on('command:browse:result', (data) => {
  const { clientId, path, entries } = data;
  if (clientId === selectedClientId) {
    currentPath = path;
    renderFileBrowser(entries, path);
  }
});

socket.on('command:error', (data) => {
  const { clientId, command, message } = data;
  const errorMsg = data.error || message || 'Unknown error';
  showToast(`Error (${command || 'unknown'}): ${errorMsg}`, 'error');
  addActivity(`Error: ${errorMsg}`, 'error', clientId);
  
  if ((command === 'screenshot') && clientId === selectedClientId) {
    resetScreenshotButton();
  }
});

socket.on('upload:complete', (data) => {
  const { clientId, filename, type, downloadUrl } = data;
  if (type !== 'screenshot') {
    // Screenshot results handled by command:screenshot:result
    addActivity(`File uploaded: ${filename}`, 'success', clientId);
    showToast(`File ready: ${filename}`, 'success');
    
    // Auto-trigger browser download
    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
});

socket.on('command:download:progress', (data) => {
  const { clientId, filename, progress, status, totalSize } = data;
  if (clientId === selectedClientId) {
    if (status === 'zipping') {
      addActivity(`Zipping: ${filename}...`, 'info', clientId);
    } else if (status === 'uploading' && progress === 0) {
      addActivity(`Uploading: ${filename} (${formatFileSize(totalSize)})...`, 'info', clientId);
    } else if (status === 'complete') {
      addActivity(`Transfer complete: ${filename}`, 'success', clientId);
    }
  }
});

// Functions
function resetScreenshotButton() {
  btnScreenshot.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg> Take Screenshot`;
  btnScreenshot.disabled = false;
}

function renderClientList() {
  clientListEl.innerHTML = '';
  
  if (clients.length === 0) {
    clientListEl.innerHTML = '<div style="color: var(--text-muted); text-align: center; padding: 2rem 1rem; font-size: 0.85rem;">No clients connected<br><span style="font-size: 0.75rem; opacity: 0.7;">Run the agent on a machine to connect</span></div>';
    return;
  }
  // Sort clients: online first, then alphabetically by hostname
  const sortedClients = [...clients].sort((a, b) => {
    if (a.status === 'online' && b.status !== 'online') return -1;
    if (a.status !== 'online' && b.status === 'online') return 1;
    return (a.hostname || '').localeCompare(b.hostname || '');
  });
  
  sortedClients.forEach(client => {
    const isOnline = client.status === 'online';
    const el = document.createElement('div');
    el.className = `client-card ${isOnline ? '' : 'offline'} ${client.id === selectedClientId ? 'active' : ''}`;
    
    const osIcon = getOSIcon(client.platform || client.os);
    
    el.innerHTML = `
      <div class="client-header-info">
        <span class="client-hostname">${osIcon} ${client.hostname || 'Unknown'}</span>
        <div class="status-dot ${isOnline ? 'online' : ''}" title="${isOnline ? 'Online' : 'Offline'}"></div>
      </div>
      <div class="client-details">
        <span>${client.ip || 'Unknown IP'}</span>
        <span>${client.os || client.platform || 'Unknown OS'}</span>
      </div>
    `;
    
    el.addEventListener('click', () => selectClient(client.id));
    clientListEl.appendChild(el);
  });
}

async function selectClient(clientId) {
  selectedClientId = clientId;
  selectedFiles.clear();
  btnDownload.disabled = true;
  renderClientList();
  
  const client = clients.find(c => c.id === clientId);
  if (!client) return;
  
  noSelectionEl.style.display = 'none';
  clientPanelEl.style.display = 'flex';
  
  updateClientHeader(client);
  
  if (!activityLog[clientId]) activityLog[clientId] = [];
  renderActivityLog(clientId);
  
  // Browse root directory
  browsePath('');
  
  // Load screenshot history via API
  try {
    const res = await fetch(`/api/files/${clientId}`);
    if (res.ok) {
      const files = await res.json();
      screenshotHistory[clientId] = files
        .filter(f => f.type === 'screenshot')
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      renderScreenshots(clientId);
    }
  } catch (err) {
    console.error('Failed to load history', err);
  }
}

function updateClientHeader(client) {
  const isOnline = client.status === 'online';
  clientHeaderEl.innerHTML = `
    <div class="header-stat">
      <span class="header-stat-label">Hostname</span>
      <span class="header-stat-value">${getOSIcon(client.platform || client.os)} ${client.hostname || 'N/A'}</span>
    </div>
    <div class="header-stat">
      <span class="header-stat-label">Status</span>
      <span class="header-stat-value" style="color: ${isOnline ? 'var(--success)' : 'var(--text-muted)'}">
        ${isOnline ? '● Online' : '○ Offline'}
      </span>
    </div>
    <div class="header-stat">
      <span class="header-stat-label">IP Address</span>
      <span class="header-stat-value">${client.ip || 'N/A'}</span>
    </div>
    <div class="header-stat">
      <span class="header-stat-label">OS</span>
      <span class="header-stat-value">${client.os || 'N/A'}</span>
    </div>
    <div class="header-stat">
      <span class="header-stat-label">Platform</span>
      <span class="header-stat-value">${client.platform || 'N/A'}</span>
    </div>
    <div class="header-stat">
      <span class="header-stat-label">Connected Since</span>
      <span class="header-stat-value">${client.connectedAt ? formatDate(client.connectedAt) : 'N/A'}</span>
    </div>
    <div class="header-stat">
      <span class="header-stat-label">Client ID</span>
      <span class="header-stat-value" style="font-size: 0.75rem; font-family: monospace; opacity: 0.7;">${client.id || 'N/A'}</span>
    </div>
  `;
}

function takeScreenshot() {
  if (!selectedClientId) return;
  const client = clients.find(c => c.id === selectedClientId);
  if (!client || client.status !== 'online') {
    showToast('Client is offline', 'error');
    return;
  }
  
  btnScreenshot.innerHTML = `<div style="width:16px;height:16px;border:2px solid #fff;border-top-color:transparent;border-radius:50%;animation:spin 1s linear infinite;"></div> Capturing...`;
  btnScreenshot.disabled = true;
  
  socket.emit('command:screenshot', { clientId: selectedClientId });
  addActivity('Requested screenshot', 'info', selectedClientId);
}

function renderScreenshots(clientId) {
  const history = screenshotHistory[clientId] || [];
  
  if (history.length > 0) {
    const latest = history[0];
    screenshotLatest.innerHTML = `<img src="${latest.downloadUrl}" alt="Latest Screenshot" />`;
  } else {
    screenshotLatest.innerHTML = `<div class="empty-state" style="min-height:200px;font-size:0.9rem;">No screenshots yet — click "Take Screenshot" to capture one</div>`;
  }
  
  screenshotGrid.innerHTML = history.slice(1).map(shot => `
    <div class="screenshot-card" onclick="window.open('${shot.downloadUrl}', '_blank')">
      <img src="${shot.downloadUrl}" alt="Screenshot" loading="lazy" />
      <div class="screenshot-overlay">
        <span>${formatDate(shot.timestamp)}</span>
        <a href="${shot.downloadUrl}" download class="btn-icon" title="Download" onclick="event.stopPropagation()"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg></a>
      </div>
    </div>
  `).join('');
}

function browsePath(path) {
  if (!selectedClientId) return;
  const client = clients.find(c => c.id === selectedClientId);
  if (!client || client.status !== 'online') {
    if (path !== '') showToast('Client is offline', 'error');
    return;
  }
  
  selectedFiles.clear();
  btnDownload.disabled = true;
  fileList.innerHTML = `
    <tr><td colspan="6"><div class="skeleton" style="height:20px;width:100%;border-radius:4px;margin:4px 0;"></div></td></tr>
    <tr><td colspan="6"><div class="skeleton" style="height:20px;width:85%;border-radius:4px;margin:4px 0;"></div></td></tr>
    <tr><td colspan="6"><div class="skeleton" style="height:20px;width:92%;border-radius:4px;margin:4px 0;"></div></td></tr>
  `;
  socket.emit('command:browse', { clientId: selectedClientId, path });
}

function renderFileBrowser(entries, path) {
  // Breadcrumbs
  const sep = path.includes('\\') ? '\\' : '/';
  const parts = path.split(/[/\\]/).filter(Boolean);
  let bcHtml = `<span class="breadcrumb-item" onclick="browsePath('')">🏠 Root</span>`;
  
  let currPath = '';
  parts.forEach((part, i) => {
    if (i === 0 && part.endsWith(':')) {
      // Windows drive letter
      currPath = part + '\\';
    } else {
      currPath += (currPath && !currPath.endsWith(sep) ? sep : '') + part;
    }
    const escapedPath = currPath.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    bcHtml += `<span class="breadcrumb-separator">›</span><span class="breadcrumb-item" onclick="browsePath('${escapedPath}')">${part}</span>`;
  });
  breadcrumbsEl.innerHTML = bcHtml;
  
  // Parent dir link
  let parentRow = '';
  if (path && path !== '/') {
    const lastSep = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    const parentPath = lastSep > 0 ? path.substring(0, lastSep) : '';
    const escapedParent = parentPath.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    parentRow = `<tr class="folder" onclick="browsePath('${escapedParent}')">
      <td><span class="file-icon">📁</span></td>
      <td colspan="5" style="font-weight:500;">..</td>
    </tr>`;
  }
  
  // Sort: folders first, then alphabetical
  entries.sort((a, b) => {
    if (a.isDirectory && !b.isDirectory) return -1;
    if (!a.isDirectory && b.isDirectory) return 1;
    return a.name.localeCompare(b.name);
  });
  
  const sep2 = path.includes('\\') ? '\\' : '/';
  
  fileList.innerHTML = parentRow + entries.map(entry => {
    // For Windows drives, fullPath should be the driveLetter
    const itemName = entry.driveLetter ? entry.driveLetter : entry.name;
    const fullPath = entry.driveLetter ? entry.driveLetter : (path ? (path + (path.endsWith('/') || path.endsWith('\\') ? '' : sep2) + itemName) : itemName);
    const escapedFullPath = fullPath.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const hasError = entry.permissions === '-' || entry.error;
    
    let sizeDisplay = entry.isDirectory ? '--' : formatFileSize(entry.size);
    if (entry.driveLetter && entry.size > 0) {
      sizeDisplay = `${formatFileSize(entry.freeSpace)} free of ${formatFileSize(entry.size)}`;
    }
    
    let typeDisplay = entry.isDirectory ? 'Folder' : getExtension(entry.name);
    if (entry.driveLetter) {
      typeDisplay = entry.fileSystem ? `Drive (${entry.fileSystem})` : 'Drive';
    }
    
    return `
    <tr class="${entry.isDirectory ? 'folder' : 'file'} ${hasError ? 'inaccessible' : ''}" 
        data-path="${fullPath}" 
        ${entry.isDirectory && !hasError ? `onclick="browsePath('${escapedFullPath}')"` : ''}>
      <td><span class="file-icon">${entry.driveLetter ? '💾' : getFileIcon(entry.name, entry.isDirectory)}</span></td>
      <td>${entry.name}${hasError ? ' <span style="color:var(--error);font-size:0.75rem;">🔒</span>' : ''}</td>
      <td style="${entry.driveLetter ? 'font-size: 0.8rem; color: var(--text-secondary);' : ''}">${sizeDisplay}</td>
      <td>${typeDisplay}</td>
      <td>${entry.modified ? formatDate(entry.modified) : '--'}</td>
      <td>
        ${!hasError && !entry.driveLetter ? `<button class="btn-icon" onclick="event.stopPropagation(); downloadItem('${escapedFullPath}', ${entry.isDirectory})" title="${entry.isDirectory ? 'Download as ZIP' : 'Download'}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg></button>` : ''}
      </td>
    </tr>`;
  }).join('');
}

function downloadItem(path, isDirectory) {
  if (!selectedClientId) return;
  const client = clients.find(c => c.id === selectedClientId);
  if (!client || client.status !== 'online') {
    showToast('Client is offline', 'error');
    return;
  }
  socket.emit('command:download', { clientId: selectedClientId, path, isDirectory });
  addActivity(`Requested ${isDirectory ? 'directory (ZIP)' : 'file'} download: ${path.split(/[/\\]/).pop()}`, 'info', selectedClientId);
  showToast(`Download requested: ${path.split(/[/\\]/).pop()}`, 'info');
}

function addActivity(message, type, clientId) {
  if (!clientId) return;
  if (!activityLog[clientId]) activityLog[clientId] = [];
  activityLog[clientId].unshift({ message, type, timestamp: new Date().toISOString() });
  // Keep only last 100 entries
  if (activityLog[clientId].length > 100) activityLog[clientId] = activityLog[clientId].slice(0, 100);
  if (clientId === selectedClientId) {
    renderActivityLog(clientId);
  }
}

function renderActivityLog(clientId) {
  const log = activityLog[clientId] || [];
  if (log.length === 0) {
    activityLogEl.innerHTML = `<div class="empty-state" style="min-height:200px;font-size:0.9rem;">No activity yet</div>`;
    return;
  }
  
  activityLogEl.innerHTML = log.map(item => `
    <div class="activity-item">
      <div class="activity-icon ${item.type}"></div>
      <div class="activity-content">
        <div class="activity-time">${formatDate(item.timestamp)}</div>
        <div class="activity-message">${item.message}</div>
      </div>
    </div>
  `).join('');
}

// Helpers
function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  const duration = type === 'error' ? 8000 : 5000;
  toast.innerHTML = `
    <div style="color: ${type === 'success' ? 'var(--success)' : type === 'error' ? 'var(--error)' : type === 'warning' ? 'var(--warning)' : 'var(--accent-primary)'}; font-weight: 600; margin-bottom: 0.25rem; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.05em;">
      ${type.charAt(0).toUpperCase() + type.slice(1)}
    </div>
    <div style="font-size: 0.9rem;">${message}</div>
    <div class="toast-progress">
      <div class="toast-progress-bar" style="color: ${type === 'success' ? 'var(--success)' : type === 'error' ? 'var(--error)' : type === 'warning' ? 'var(--warning)' : 'var(--accent-primary)'}; animation-duration: ${duration}ms;"></div>
    </div>
  `;
  
  toastContainer.appendChild(toast);
  
  setTimeout(() => {
    toast.style.animation = 'slideIn 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275) reverse forwards';
    setTimeout(() => toast.remove(), 300);
  }, duration);
}

function formatFileSize(bytes) {
  if (bytes === 0 || bytes === undefined || bytes === null) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatDate(isoString) {
  if (!isoString) return '--';
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return '--';
  const now = new Date();
  const diff = now - date;
  
  if (diff < 0) return 'Just now';
  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago';
  if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago';
  return date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function getOSIcon(platform) {
  if (!platform) return '💻';
  platform = platform.toLowerCase();
  if (platform.includes('win')) return '🪟';
  if (platform.includes('mac') || platform.includes('darwin')) return '🍎';
  if (platform.includes('linux')) return '🐧';
  return '💻';
}

function getExtension(filename) {
  if (!filename) return 'FILE';
  const parts = filename.split('.');
  return parts.length > 1 ? parts.pop().toUpperCase() : 'FILE';
}

function getFileIcon(name, isDirectory) {
  if (isDirectory) return '📁';
  const ext = getExtension(name).toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'ico'].includes(ext)) return '🖼️';
  if (['zip', 'rar', 'tar', 'gz', '7z', 'bz2', 'xz'].includes(ext)) return '🗜️';
  if (['pdf'].includes(ext)) return '📕';
  if (['doc', 'docx'].includes(ext)) return '📘';
  if (['xls', 'xlsx', 'csv'].includes(ext)) return '📊';
  if (['ppt', 'pptx'].includes(ext)) return '📙';
  if (['txt', 'md', 'log', 'cfg', 'ini', 'conf'].includes(ext)) return '📝';
  if (['js', 'ts', 'py', 'java', 'c', 'cpp', 'h', 'cs', 'go', 'rs', 'rb', 'php'].includes(ext)) return '💻';
  if (['html', 'css', 'scss', 'less'].includes(ext)) return '🌐';
  if (['json', 'xml', 'yaml', 'yml', 'toml'].includes(ext)) return '⚙️';
  if (['mp3', 'wav', 'ogg', 'flac', 'aac', 'wma'].includes(ext)) return '🎵';
  if (['mp4', 'avi', 'mkv', 'webm', 'mov', 'wmv'].includes(ext)) return '🎬';
  if (['exe', 'msi', 'dmg', 'app', 'deb', 'rpm'].includes(ext)) return '⚡';
  if (['sh', 'bat', 'cmd', 'ps1'].includes(ext)) return '📜';
  if (['dll', 'so', 'dylib'].includes(ext)) return '🔧';
  return '📄';
}

// Global styles for JS added elements
const style = document.createElement('style');
style.textContent = `
  @keyframes spin { 100% { transform: rotate(360deg); } }
  .inaccessible { opacity: 0.5; }
  .inaccessible:hover { opacity: 0.7; }
`;
document.head.appendChild(style);
