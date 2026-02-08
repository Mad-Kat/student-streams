const mediasoup = require('mediasoup');
const config = require('../config');

let worker;
let webRtcServer;

async function getWorker() {
  if (!worker) {
    worker = await mediasoup.createWorker(config.mediasoup.worker);
    console.log('[mediasoup] Worker created, pid:', worker.pid);

    worker.on('died', () => {
      console.error('[mediasoup] Worker died, exiting');
      process.exit(1);
    });

    // Create shared WebRtcServer on fixed port
    webRtcServer = await worker.createWebRtcServer(config.mediasoup.webRtcServer);
    console.log('[mediasoup] WebRtcServer created, port:', config.mediasoup.webRtcServer.listenInfos[0].port);
  }
  return worker;
}

async function createRouter() {
  const w = await getWorker();
  const router = await w.createRouter({
    mediaCodecs: config.mediasoup.router.mediaCodecs,
  });
  console.log('[mediasoup] Router created, id:', router.id);
  return router;
}

async function createWebRtcTransport(router) {
  await getWorker(); // ensure webRtcServer exists

  const transport = await router.createWebRtcTransport({
    ...config.mediasoup.webRtcTransport,
    webRtcServer,
  });


  return {
    transport,
    params: {
      id: transport.id,
      iceParameters: transport.iceParameters,
      iceCandidates: transport.iceCandidates,
      dtlsParameters: transport.dtlsParameters,
      iceServers: config.mediasoup.iceServers,
    },
  };
}

module.exports = { getWorker, createRouter, createWebRtcTransport };
