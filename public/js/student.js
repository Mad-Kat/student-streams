/* global io, mediasoupClient */

const socket = io();
let device;
let sendTransport;

const $ = (sel) => document.querySelector(sel);

function setStatus(msg, type = 'info') {
  const el = $('#status');
  el.textContent = msg;
  el.className = `status-bar ${type}`;
}

// ── Join session ──

$('#btn-join').addEventListener('click', async () => {
  const code = $('#input-code').value.trim();
  const name = $('#input-name').value.trim();

  if (!/^\d{4}$/.test(code)) return setStatus('Enter a 4-digit code', 'error');
  if (!name) return setStatus('Enter your name', 'error');

  setStatus('Joining...');

  socket.emit('join-session', { code, name }, async (res) => {
    if (res.error) return setStatus(res.error, 'error');

    // Load mediasoup Device
    device = new mediasoupClient.Device();
    await device.load({ routerRtpCapabilities: res.rtpCapabilities });

    // Create send transport
    socket.emit('create-transport', { direction: 'send' }, async (params) => {
      if (params.error) return setStatus(params.error, 'error');

      sendTransport = device.createSendTransport(params);

      sendTransport.on('connect', ({ dtlsParameters }, callback, errback) => {
        socket.emit('connect-transport', {
          transportId: sendTransport.id,
          dtlsParameters,
        }, (res) => {
          if (res.error) return errback(new Error(res.error));
          callback();
        });
      });

      sendTransport.on('produce', ({ kind, rtpParameters }, callback, errback) => {
        socket.emit('produce', {
          transportId: sendTransport.id,
          kind,
          rtpParameters,
        }, (res) => {
          if (res.error) return errback(new Error(res.error));
          callback({ id: res.producerId });
        });
      });

      // Show source selection
      $('#join-form').classList.add('hidden');
      $('#source-select').classList.remove('hidden');
      setStatus('Connected! Choose what to share.');
    });
  });
});

// ── Source selection ──

$('#btn-screen').addEventListener('click', () => startSharing('screen'));
$('#btn-camera').addEventListener('click', () => startSharing('camera'));

async function startSharing(source) {
  try {
    let stream;
    if (source === 'screen') {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { max: 15 } },
        audio: false,
      });
      $('#sharing-label').textContent = 'Sharing your screen';
    } else {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { max: 15 } },
        audio: true,
      });
      $('#sharing-label').textContent = 'Sharing your camera';
    }

    // Show preview
    const preview = $('#preview');
    preview.srcObject = stream;
    $('#source-select').classList.add('hidden');
    $('#preview-container').classList.remove('hidden');

    // Produce video track
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      await sendTransport.produce({ track: videoTrack });

      videoTrack.onended = () => {
        setStatus('Sharing stopped', 'info');
      };
    }

    // Produce audio track (camera mode)
    const audioTrack = stream.getAudioTracks()[0];
    if (audioTrack) {
      await sendTransport.produce({ track: audioTrack });
    }

    setStatus('Streaming live');
  } catch (err) {
    if (err.name === 'NotAllowedError') {
      setStatus('Permission denied. Please allow access.', 'error');
    } else {
      setStatus(`Error: ${err.message}`, 'error');
    }
  }
}

// ── Session ended by teacher ──

socket.on('session-ended', () => {
  setStatus('Session ended by teacher', 'error');
  if (sendTransport) sendTransport.close();
});

socket.on('disconnect', () => {
  setStatus('Disconnected from server', 'error');
});
