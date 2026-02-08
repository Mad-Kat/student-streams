const express = require('express');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');
const config = require('./config');
const { createRouter, createWebRtcTransport } = require('./lib/mediasoup-manager');
const sessions = require('./lib/sessions');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));

let server;
if (config.server.https) {
  const certPath = path.join(__dirname, 'certs');
  if (!fs.existsSync(path.join(certPath, 'key.pem'))) {
    console.error(
      'HTTPS mode requires certs/key.pem and certs/cert.pem.\n' +
      'Generate with: openssl req -x509 -newkey rsa:2048 -keyout certs/key.pem -out certs/cert.pem -days 365 -nodes -subj "/CN=localhost"'
    );
    process.exit(1);
  }
  server = https.createServer(
    {
      key: fs.readFileSync(path.join(certPath, 'key.pem')),
      cert: fs.readFileSync(path.join(certPath, 'cert.pem')),
    },
    app
  );
  console.log('[server] HTTPS mode enabled');
} else {
  server = http.createServer(app);
}

const io = new Server(server);

io.on('connection', (socket) => {
  console.log(`[socket] Connected: ${socket.id}`);

  // ── Teacher: create session ──
  socket.on('create-session', async (_, cb) => {
    try {
      const router = await createRouter();
      const session = sessions.createSession(socket.id, router);
      socket.join(session.code);
      console.log(`[session] Created: ${session.code} by ${socket.id}`);
      cb({
        code: session.code,
        rtpCapabilities: router.rtpCapabilities,
      });
    } catch (err) {
      console.error('[create-session]', err);
      cb({ error: err.message });
    }
  });

  // ── Student: join session ──
  socket.on('join-session', ({ code, name }, cb) => {
    const session = sessions.getSession(code);
    if (!session) return cb({ error: 'Session not found' });

    sessions.addStudent(code, socket.id, name);
    socket.join(code);

    // Notify teacher
    io.to(session.teacherSocketId).emit('student-joined', {
      socketId: socket.id,
      name,
    });

    console.log(`[session] ${name} joined ${code}`);
    cb({ rtpCapabilities: session.router.rtpCapabilities });
  });

  // ── Create WebRTC transport (send or recv) ──
  socket.on('create-transport', async ({ direction }, cb) => {
    try {
      // Find which session this socket belongs to
      let session = sessions.getSessionByTeacher(socket.id);
      let role = 'teacher';
      if (!session) {
        session = sessions.getSessionByStudent(socket.id);
        role = 'student';
      }
      if (!session) return cb({ error: 'Not in a session' });

      const { transport, params } = await createWebRtcTransport(session.router);

      if (role === 'teacher') {
        session.teacherTransport = transport;
      } else {
        const student = session.students.get(socket.id);
        student.transport = transport;
      }

      console.log(`[transport] Created ${direction} for ${role} ${socket.id}`);
      cb(params);
    } catch (err) {
      console.error('[create-transport]', err);
      cb({ error: err.message });
    }
  });

  // ── Connect transport (DTLS handshake) ──
  socket.on('connect-transport', async ({ transportId, dtlsParameters }, cb) => {
    try {
      let session = sessions.getSessionByTeacher(socket.id);
      let transport;

      if (session && session.teacherTransport?.id === transportId) {
        transport = session.teacherTransport;
      } else {
        session = sessions.getSessionByStudent(socket.id);
        if (session) {
          const student = session.students.get(socket.id);
          if (student?.transport?.id === transportId) {
            transport = student.transport;
          }
        }
      }

      if (!transport) return cb({ error: 'Transport not found' });

      await transport.connect({ dtlsParameters });
      console.log(`[transport] Connected: ${transportId}`);
      cb({});
    } catch (err) {
      console.error('[connect-transport]', err);
      cb({ error: err.message });
    }
  });

  // ── Student: produce (send media track) ──
  socket.on('produce', async ({ transportId, kind, rtpParameters }, cb) => {
    try {
      const session = sessions.getSessionByStudent(socket.id);
      if (!session) return cb({ error: 'Not in a session' });

      const student = session.students.get(socket.id);
      if (!student?.transport || student.transport.id !== transportId) {
        return cb({ error: 'Transport not found' });
      }

      const producer = await student.transport.produce({ kind, rtpParameters });
      student.producers.set(producer.id, producer);

      producer.on('transportclose', () => {
        student.producers.delete(producer.id);
      });

      console.log(`[produce] ${kind} producer ${producer.id} from ${socket.id}`);

      // Notify teacher about new producer
      io.to(session.teacherSocketId).emit('new-producer', {
        producerId: producer.id,
        socketId: socket.id,
        name: student.name,
        kind,
      });

      cb({ producerId: producer.id });
    } catch (err) {
      console.error('[produce]', err);
      cb({ error: err.message });
    }
  });

  // ── Teacher: consume a student's producer ──
  socket.on('consume', async ({ producerId, rtpCapabilities }, cb) => {
    try {
      const session = sessions.getSessionByTeacher(socket.id);
      if (!session) return cb({ error: 'Not a teacher' });

      if (!session.router.canConsume({ producerId, rtpCapabilities })) {
        return cb({ error: 'Cannot consume' });
      }

      const consumer = await session.teacherTransport.consume({
        producerId,
        rtpCapabilities,
        paused: true, // mediasoup best practice: start paused
      });

      session.teacherConsumers.set(consumer.id, consumer);

      consumer.on('transportclose', () => {
        session.teacherConsumers.delete(consumer.id);
      });
      consumer.on('producerclose', () => {
        session.teacherConsumers.delete(consumer.id);
        io.to(session.teacherSocketId).emit('producer-closed', {
          consumerId: consumer.id,
          producerId,
        });
      });

      console.log(`[consume] Teacher consuming producer ${producerId}`);
      cb({
        consumerId: consumer.id,
        producerId,
        kind: consumer.kind,
        rtpParameters: consumer.rtpParameters,
      });
    } catch (err) {
      console.error('[consume]', err);
      cb({ error: err.message });
    }
  });

  // ── Teacher: resume a paused consumer ──
  socket.on('resume-consumer', async ({ consumerId }, cb) => {
    try {
      const session = sessions.getSessionByTeacher(socket.id);
      if (!session) return cb({ error: 'Not a teacher' });

      const consumer = session.teacherConsumers.get(consumerId);
      if (!consumer) return cb({ error: 'Consumer not found' });

      await consumer.resume();
      console.log(`[resume] Consumer ${consumerId} resumed`);
      cb({});
    } catch (err) {
      console.error('[resume-consumer]', err);
      cb({ error: err.message });
    }
  });

  // ── Disconnect handling ──
  socket.on('disconnect', () => {
    console.log(`[socket] Disconnected: ${socket.id}`);

    // Check if teacher disconnected
    const teacherSession = sessions.getSessionByTeacher(socket.id);
    if (teacherSession) {
      // Notify all students
      io.to(teacherSession.code).emit('session-ended');
      sessions.destroySession(teacherSession.code);
      return;
    }

    // Check if student disconnected
    const result = sessions.removeStudent(socket.id);
    if (result) {
      const { session, student } = result;
      // Notify teacher
      io.to(session.teacherSocketId).emit('student-left', {
        socketId: socket.id,
        name: student.name,
      });
    }
  });
});

server.listen(config.server.port, () => {
  const proto = config.server.https ? 'https' : 'http';
  console.log(`[server] Listening on ${proto}://localhost:${config.server.port}`);
});
