/* global io, mediasoupClient */

const socket = io();
let device;
let recvTransport;
let rtpCapabilities;

const $ = (sel) => document.querySelector(sel);
const students = new Map(); // socketId → { name, consumers: Map<consumerId, { consumer, kind }> }

function setStatus(msg, type = 'info') {
  const el = $('#status');
  el.textContent = msg;
  el.className = `status-bar ${type}`;
}

function updateStudentCount() {
  $('#student-count').textContent = `${students.size} student${students.size !== 1 ? 's' : ''}`;
}

// ── Create session ──

$('#btn-create').addEventListener('click', async () => {
  setStatus('Creating session...');

  socket.emit('create-session', null, async (res) => {
    if (res.error) return setStatus(res.error, 'error');

    rtpCapabilities = res.rtpCapabilities;

    // Load mediasoup Device
    device = new mediasoupClient.Device();
    await device.load({ routerRtpCapabilities: rtpCapabilities });

    // Create recv transport
    socket.emit('create-transport', { direction: 'recv' }, async (params) => {
      if (params.error) return setStatus(params.error, 'error');

      recvTransport = device.createRecvTransport(params);

      recvTransport.on('connect', ({ dtlsParameters }, callback, errback) => {
        socket.emit('connect-transport', {
          transportId: recvTransport.id,
          dtlsParameters,
        }, (res) => {
          if (res.error) return errback(new Error(res.error));
          callback();
        });
      });

      // Update UI
      $('#session-code').textContent = res.code;
      $('#setup').classList.add('hidden');
      $('#session-info').classList.remove('hidden');
      $('#grid').classList.remove('hidden');
      setStatus(`Session ${res.code} ready. Waiting for students...`);
    });
  });
});

// ── Student joined ──

socket.on('student-joined', ({ socketId, name }) => {
  students.set(socketId, { name, consumers: new Map() });
  updateStudentCount();
  setStatus(`${name} joined`);
});

// ── New producer from student → consume it ──

socket.on('new-producer', async ({ producerId, socketId, name, kind }) => {
  // Ensure student entry exists
  if (!students.has(socketId)) {
    students.set(socketId, { name, consumers: new Map() });
    updateStudentCount();
  }

  socket.emit('consume', {
    producerId,
    rtpCapabilities: device.rtpCapabilities,
  }, async (res) => {
    if (res.error) {
      console.error('consume error:', res.error);
      return;
    }

    const consumer = await recvTransport.consume({
      id: res.consumerId,
      producerId: res.producerId,
      kind: res.kind,
      rtpParameters: res.rtpParameters,
    });

    const student = students.get(socketId);
    student.consumers.set(consumer.id, { consumer, kind: res.kind });

    // Attach track to tile immediately (track exists but may be paused)
    renderStudentTile(socketId, student);

    // Then resume on server — media will start flowing
    socket.emit('resume-consumer', { consumerId: consumer.id }, (resp) => {
      if (resp.error) console.error('resume error:', resp.error);
      console.log(`Consumer ${consumer.id} resumed, track.readyState=${consumer.track.readyState}, track.muted=${consumer.track.muted}`);
    });
  });
});

// ── Render / update a student's tile ──

// Persistent MediaStream per student so we don't recreate on every track add
const studentStreams = new Map(); // socketId → MediaStream

function getOrCreateStream(socketId) {
  if (!studentStreams.has(socketId)) {
    studentStreams.set(socketId, new MediaStream());
  }
  return studentStreams.get(socketId);
}

function syncStream(socketId, student) {
  const stream = getOrCreateStream(socketId);
  // Remove tracks no longer in consumers
  const consumerTrackIds = new Set();
  for (const { consumer } of student.consumers.values()) {
    consumerTrackIds.add(consumer.track.id);
  }
  for (const track of stream.getTracks()) {
    if (!consumerTrackIds.has(track.id)) {
      stream.removeTrack(track);
    }
  }
  // Add new tracks
  const existingTrackIds = new Set(stream.getTracks().map((t) => t.id));
  for (const { consumer } of student.consumers.values()) {
    if (!existingTrackIds.has(consumer.track.id)) {
      stream.addTrack(consumer.track);
    }
  }
  return stream;
}

function renderStudentTile(socketId, student) {
  let tile = document.getElementById(`tile-${socketId}`);
  if (!tile) {
    tile = document.createElement('div');
    tile.id = `tile-${socketId}`;
    tile.className = 'stream-tile';
    tile.innerHTML = `
      <video autoplay playsinline muted></video>
      <div class="label">${escapeHtml(student.name)}</div>
    `;
    tile.addEventListener('click', () => openModal(socketId));
    $('#grid').appendChild(tile);
  }

  const video = tile.querySelector('video');
  const stream = syncStream(socketId, student);

  // Only reassign srcObject if it changed (avoid restarting playback)
  if (video.srcObject !== stream) {
    video.srcObject = stream;
  }
  video.play().catch(() => {});

  // Update modal if this student is currently shown
  updateModalIfActive(socketId);
}

// ── Modal (click-to-enlarge) ──

let activeModalSocketId = null;

function openModal(socketId) {
  const student = students.get(socketId);
  if (!student) return;

  activeModalSocketId = socketId;
  const modal = $('#modal');
  const video = $('#modal-video');

  $('#modal-name').textContent = student.name;
  video.srcObject = getOrCreateStream(socketId);
  video.play().catch(() => {});

  modal.classList.remove('hidden');
  modal.focus();
}

function closeModal() {
  const modal = $('#modal');
  const video = $('#modal-video');
  modal.classList.add('hidden');
  video.srcObject = null;
  activeModalSocketId = null;
}

function updateModalIfActive(socketId) {
  if (activeModalSocketId !== socketId) return;
  const student = students.get(socketId);
  if (!student) return closeModal();

  const video = $('#modal-video');
  if (video.srcObject !== getOrCreateStream(socketId)) {
    video.srcObject = getOrCreateStream(socketId);
  }
  video.play().catch(() => {});
}

$('#modal-close').addEventListener('click', closeModal);
$('.modal-backdrop').addEventListener('click', closeModal);
$('#modal').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});

// ── Producer closed (student stopped a track) ──

socket.on('producer-closed', ({ consumerId }) => {
  for (const [socketId, student] of students) {
    if (student.consumers.has(consumerId)) {
      const { consumer } = student.consumers.get(consumerId);
      consumer.close();
      student.consumers.delete(consumerId);

      if (student.consumers.size === 0) {
        removeTile(socketId);
      } else {
        renderStudentTile(socketId, student);
      }
      break;
    }
  }
});

// ── Student left ──

socket.on('student-left', ({ socketId, name }) => {
  const student = students.get(socketId);
  if (student) {
    for (const { consumer } of student.consumers.values()) {
      consumer.close();
    }
    students.delete(socketId);
  }
  removeTile(socketId);
  updateStudentCount();
  setStatus(`${name} left`);
});

function removeTile(socketId) {
  const tile = document.getElementById(`tile-${socketId}`);
  if (tile) tile.remove();
  studentStreams.delete(socketId);
  if (activeModalSocketId === socketId) closeModal();
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

socket.on('disconnect', () => {
  setStatus('Disconnected from server', 'error');
});
