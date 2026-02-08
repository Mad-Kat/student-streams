const sessions = new Map();

function generateCode() {
  let code;
  do {
    code = String(Math.floor(1000 + Math.random() * 9000));
  } while (sessions.has(code));
  return code;
}

function createSession(teacherSocketId, router) {
  const code = generateCode();
  const session = {
    code,
    teacherSocketId,
    router,
    students: new Map(),       // socketId → { name, producers: Map<producerId, producer>, transport }
    teacherTransport: null,
    teacherConsumers: new Map(), // consumerId → consumer
  };
  sessions.set(code, session);
  return session;
}

function getSession(code) {
  return sessions.get(code);
}

function getSessionByTeacher(socketId) {
  for (const session of sessions.values()) {
    if (session.teacherSocketId === socketId) return session;
  }
  return null;
}

function getSessionByStudent(socketId) {
  for (const session of sessions.values()) {
    if (session.students.has(socketId)) return session;
  }
  return null;
}

function addStudent(code, socketId, name) {
  const session = sessions.get(code);
  if (!session) return null;
  const student = { name, producers: new Map(), transport: null };
  session.students.set(socketId, student);
  return student;
}

function removeStudent(socketId) {
  const session = getSessionByStudent(socketId);
  if (!session) return null;
  const student = session.students.get(socketId);
  // Close producers
  for (const producer of student.producers.values()) {
    producer.close();
  }
  // Close transport
  if (student.transport) {
    student.transport.close();
  }
  session.students.delete(socketId);
  return { session, student };
}

function destroySession(code) {
  const session = sessions.get(code);
  if (!session) return;

  // Close all student transports/producers
  for (const [, student] of session.students) {
    for (const producer of student.producers.values()) {
      producer.close();
    }
    if (student.transport) student.transport.close();
  }

  // Close teacher consumers/transport
  for (const consumer of session.teacherConsumers.values()) {
    consumer.close();
  }
  if (session.teacherTransport) {
    session.teacherTransport.close();
  }

  // Close router
  session.router.close();

  sessions.delete(code);
  console.log(`[sessions] Session ${code} destroyed`);
}

module.exports = {
  createSession,
  getSession,
  getSessionByTeacher,
  getSessionByStudent,
  addStudent,
  removeStudent,
  destroySession,
};
