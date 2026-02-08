const announcedIp = process.env.ANNOUNCED_IP || '127.0.0.1';

module.exports = {
  server: {
    port: parseInt(process.env.PORT, 10) || 3000,
    https: process.env.HTTPS === '1' || process.argv.includes('--https'),
  },

  mediasoup: {
    worker: {
      rtcMinPort: 40000,
      rtcMaxPort: 40200,
      logLevel: 'warn',
    },

    router: {
      mediaCodecs: [
        {
          kind: 'audio',
          mimeType: 'audio/opus',
          clockRate: 48000,
          channels: 2,
        },
        {
          kind: 'video',
          mimeType: 'video/VP8',
          clockRate: 90000,
          parameters: {
            'x-google-start-bitrate': 1000,
          },
        },
      ],
    },

    // Shared WebRtcServer — all transports use one ICE/DTLS port
    webRtcServer: {
      listenInfos: [
        { protocol: 'udp', ip: '0.0.0.0', announcedAddress: announcedIp, port: 44444 },
        { protocol: 'tcp', ip: '0.0.0.0', announcedAddress: announcedIp, port: 44444 },
      ],
    },

    // No external STUN needed — mediasoup uses ICE Lite
    iceServers: [],

    webRtcTransport: {
      enableUdp: true,
      enableTcp: true,
      preferUdp: true,
      initialAvailableOutgoingBitrate: 1000000,
    },
  },
};
