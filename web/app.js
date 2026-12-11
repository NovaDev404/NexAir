const apiBaseInput = document.querySelector('#apiBase');
const apiTokenInput = document.querySelector('#apiToken');
const serviceDot = document.querySelector('#serviceDot');
const serviceStatus = document.querySelector('#serviceStatus');
const apiMessage = document.querySelector('#apiMessage');
const startButton = document.querySelector('#startPairing');
const cancelButton = document.querySelector('#cancelPairing');
const pairingStatus = document.querySelector('#pairingStatus');
const pairingCodeWrap = document.querySelector('#pairingCodeWrap');
const pairingCode = document.querySelector('#pairingCode');
const pairingSteps = document.querySelector('#pairingSteps');
const connectForm = document.querySelector('#connectForm');
const connectButton = document.querySelector('#connectDevice');
const connectMessage = document.querySelector('#connectMessage');
const serverRecord = document.querySelector('#serverRecord');
const serverRecordOutput = document.querySelector('#serverRecordOutput');
const toggleServerRecord = document.querySelector('#toggleServerRecord');

let activeSessionId = sessionStorage.getItem('nexair.sessionId') || '';
let serverRecordRevealed = false;
let pollStopped = false;

apiBaseInput.value = sessionStorage.getItem('nexair.apiBase') || (location.protocol === 'http:' || location.protocol === 'https:' ? location.origin : '');
apiTokenInput.value = sessionStorage.getItem('nexair.apiToken') || '';

function setServiceState(online, message) {
  serviceDot.classList.toggle('offline', !online);
  serviceStatus.textContent = message;
}

function getApiBase() {
  const value = apiBaseInput.value.trim().replace(/\/+$/, '');
  if (!value) throw new Error('Enter the NexAir server URL first.');
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('The server URL must use HTTPS (or HTTP for local testing).');
  }
  return value;
}

async function apiRequest(route, options) {
  const base = getApiBase();
  const token = apiTokenInput.value.trim();
  if (!token) throw new Error('Enter the NexAir API token first.');
  sessionStorage.setItem('nexair.apiBase', base);
  sessionStorage.setItem('nexair.apiToken', token);

  const response = await fetch(base + route, {
    ...(options || {}),
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + token,
      ...((options && options.headers) || {})
    }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'NexAir request failed (' + response.status + ').');
  return payload;
}

document.querySelector('#checkServer').addEventListener('click', async () => {
  try {
    const base = getApiBase();
    const response = await fetch(base + '/api/health');
    const health = await response.json();
    if (!response.ok || !health.ok) throw new Error('NexAir did not respond successfully.');
    setServiceState(true, 'Server online');
    apiMessage.textContent = 'Connected to NexAir. Initial pairing ' + (health.pairingEnabled ? 'enabled' : 'disabled') + '; VPN connection test ' + (health.vpnConnectEnabled ? 'enabled' : 'disabled') + '.';
    sessionStorage.setItem('nexair.apiBase', base);
  } catch (error) {
    setServiceState(false, 'Server unavailable');
    apiMessage.textContent = error.message;
  }
});

function renderSession(data) {
  pairingStatus.textContent = 'Session ' + data.id + ' · ' + data.status;
  cancelButton.disabled = data.status !== 'waiting';
  startButton.disabled = data.status === 'waiting';
  pairingCodeWrap.hidden = !data.code || data.status !== 'waiting';
  pairingCode.textContent = data.code || '------';
  pairingSteps.hidden = data.status !== 'waiting';
  if (data.device && data.device.udid) document.querySelector('#deviceUdid').value = data.device.udid;
  if (data.status === 'paired') {
    pairingStatus.textContent = 'Pairing complete. The RPPairing record is saved privately on the server.';
    serverRecord.hidden = !data.recordAvailable;
    if (data.record) serverRecordOutput.textContent = JSON.stringify(data.record, null, 2);
    if (data.device && data.device.udid) {
      connectMessage.textContent = 'Pairing record found for ' + data.device.udid + '. Enter the iPhone VPN address to test a server-initiated connection.';
    }
  } else if (data.status === 'failed') {
    pairingStatus.textContent = data.error || 'Pairing failed. Check the server logs and VPN/Bonjour route.';
    serverRecord.hidden = true;
  } else if (data.status === 'cancelled') {
    pairingStatus.textContent = 'Pairing session cancelled.';
  }
}

async function fetchSession(revealSecrets) {
  if (!activeSessionId) return null;
  const suffix = revealSecrets ? '?revealSecrets=1' : '';
  return apiRequest('/api/pairing/' + encodeURIComponent(activeSessionId) + suffix);
}

async function pollSession(sessionId) {
  pollStopped = false;
  const startTime = Date.now();
  while (!pollStopped && Date.now() - startTime < 7 * 60 * 1000) {
    await new Promise((resolve) => setTimeout(resolve, 2200));
    try {
      const data = await fetchSession(false);
      if (!data) return;
      renderSession(data);
      if (data.status !== 'waiting') return;
    } catch (error) {
      pairingStatus.textContent = error.message;
      return;
    }
  }
  if (!pollStopped) pairingStatus.textContent = 'The page stopped waiting. The server session may still be active; refresh the session status before starting another one.';
}

startButton.addEventListener('click', async () => {
  startButton.disabled = true;
  pairingStatus.textContent = 'Asking the NexAir server to start a pairing host…';
  pairingCodeWrap.hidden = true;
  pairingSteps.hidden = true;
  serverRecord.hidden = true;
  serverRecordRevealed = false;
  toggleServerRecord.textContent = 'Reveal sensitive values';
  try {
    const data = await apiRequest('/api/pairing/start', { method: 'POST', body: '{}' });
    activeSessionId = data.sessionId;
    sessionStorage.setItem('nexair.sessionId', activeSessionId);
    pairingStatus.textContent = 'NexAir host started. Waiting for the iPhone to discover and approve it…';
    pairingSteps.hidden = false;
    cancelButton.disabled = false;
    await pollSession(activeSessionId);
  } catch (error) {
    pairingStatus.textContent = error.message;
    startButton.disabled = false;
    cancelButton.disabled = true;
  }
});

cancelButton.addEventListener('click', async () => {
  if (!activeSessionId) return;
  pollStopped = true;
  try {
    const data = await apiRequest('/api/pairing/' + encodeURIComponent(activeSessionId) + '/cancel', {
      method: 'POST',
      body: '{}'
    });
    renderSession(data);
  } catch (error) {
    pairingStatus.textContent = error.message;
  }
});

connectForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  connectButton.disabled = true;
  connectMessage.textContent = 'The server is connecting to the iPhone through the VPN…';
  try {
    const payload = {
      vpnAddress: document.querySelector('#vpnAddress').value.trim(),
      port: document.querySelector('#vpnPort').value,
      udid: document.querySelector('#deviceUdid').value.trim()
    };
    const data = await apiRequest('/api/pairing/connect', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    connectMessage.textContent = data.message;
  } catch (error) {
    connectMessage.textContent = error.message;
  } finally {
    connectButton.disabled = false;
  }
});

toggleServerRecord.addEventListener('click', async () => {
  serverRecordRevealed = !serverRecordRevealed;
  toggleServerRecord.disabled = true;
  try {
    const data = await fetchSession(serverRecordRevealed);
    if (data && data.record) serverRecordOutput.textContent = JSON.stringify(data.record, null, 2);
    toggleServerRecord.textContent = serverRecordRevealed ? 'Hide sensitive values' : 'Reveal sensitive values';
  } catch (error) {
    serverRecordRevealed = false;
    connectMessage.textContent = error.message;
  } finally {
    toggleServerRecord.disabled = false;
  }
});

if (activeSessionId && apiTokenInput.value) {
  fetchSession(false).then((data) => {
    if (data) {
      renderSession(data);
      if (data.status === 'waiting') pollSession(activeSessionId);
    }
  }).catch(() => {
    sessionStorage.removeItem('nexair.sessionId');
    activeSessionId = '';
  });
}

/* Local-only XML plist inspector. Binary plists are intentionally not uploaded or transmitted. */
const input = document.querySelector('#pairingFile');
const dropzone = document.querySelector('#dropzone');
const localResult = document.querySelector('#localResult');
const localOutput = document.querySelector('#localOutput');
const errorBox = document.querySelector('#error');
const fileMeta = document.querySelector('#fileMeta');
const toggleLocal = document.querySelector('#toggleLocal');
let localRawText = '';
let localRevealed = false;

function showLocalError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

function maskLocalSecrets(text) {
  return text.replace(/(<key>[^<]*(?:Pair|Secret|Token|Certificate|Escrow|HostID|SystemBUID|PrivateKey)[^<]*<\/key>\s*<string>)[^<]*(<\/string>)/gi, '$1[REDACTED]$2');
}

function renderLocalFile() {
  localOutput.textContent = localRevealed ? localRawText : maskLocalSecrets(localRawText);
  toggleLocal.textContent = localRevealed ? 'Hide values' : 'Show values';
}

async function loadLocalFile(file) {
  errorBox.hidden = true;
  if (!file) return;
  if (file.size > 2097152) return showLocalError('File is larger than the 2 MB safety limit.');
  try {
    localRawText = await file.text();
    if (!localRawText.trim()) throw new Error('The selected file is empty.');
    if (!localRawText.includes('<plist')) throw new Error('This is not an XML plist. Binary plist files are not displayed by this local inspector.');
    document.querySelector('#fileName').textContent = file.name;
    fileMeta.hidden = false;
    fileMeta.textContent = file.name + ' · ' + (file.size / 1024).toFixed(1) + ' KB · processed locally';
    localRevealed = false;
    renderLocalFile();
    localResult.hidden = false;
  } catch (error) {
    showLocalError(error.message);
    localResult.hidden = true;
  }
}

input.addEventListener('change', () => loadLocalFile(input.files[0]));
toggleLocal.addEventListener('click', () => {
  localRevealed = !localRevealed;
  renderLocalFile();
});
document.querySelector('#clearFile').addEventListener('click', () => {
  input.value = '';
  localRawText = '';
  localRevealed = false;
  localResult.hidden = true;
  fileMeta.hidden = true;
  errorBox.hidden = true;
});
['dragenter', 'dragover'].forEach((name) => dropzone.addEventListener(name, (event) => {
  event.preventDefault();
  dropzone.classList.add('drag');
}));
['dragleave', 'drop'].forEach((name) => dropzone.addEventListener(name, (event) => {
  event.preventDefault();
  dropzone.classList.remove('drag');
}));
dropzone.addEventListener('drop', (event) => loadLocalFile(event.dataTransfer.files[0]));
