const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 5000;
const REQUEST_TIMEOUT_MS = 10000;
const STALL_MS = 5000;

/** Wait before attempt n, spread out so that viewers do not all come back at once */
export function retryDelay(attempt, random = Math.random()) {
    return Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** attempt) * (0.5 + random / 2);
}

async function openSession(url, onTrack, onLost) {
    // No iceServers: the media server advertises a public host candidate, a
    // STUN lookup would only slow every attempt down.
    const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' });
    // Servers may announce tracks without a stream, so they are gathered here.
    const stream = new MediaStream();
    let resource = null;

    const close = () => {
        pc.onconnectionstatechange = null;
        pc.ontrack = null;
        pc.close();
        if (resource) fetch(resource, { method: 'DELETE', keepalive: true }).catch(() => {});
        resource = null;
    };

    pc.ontrack = ({ track }) => {
        stream.addTrack(track);
        onTrack(stream);
    };
    pc.onconnectionstatechange = () => {
        if (['failed', 'disconnected'].includes(pc.connectionState)) onLost();
    };

    try {
        pc.addTransceiver('video', { direction: 'recvonly' });
        pc.addTransceiver('audio', { direction: 'recvonly' });
        await pc.setLocalDescription(await pc.createOffer());

        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/sdp' },
            body: pc.localDescription.sdp,
            signal: abort.signal,
        }).finally(() => clearTimeout(timer));
        if (!response.ok) throw new Error(`WHEP error: ${response.status}`);

        const location = response.headers.get('Location');
        if (location) resource = new URL(location, url).href;
        await pc.setRemoteDescription({ type: 'answer', sdp: await response.text() });
    } catch (error) {
        close();
        throw error;
    }

    const packetsReceived = async () => {
        let total = 0;
        for (const report of (await pc.getStats()).values()) {
            if (report.type === 'inbound-rtp') total += report.packetsReceived ?? 0;
        }
        return total;
    };

    return { close, packetsReceived };
}

/**
 * Keep a <video> fed from a WHEP endpoint, reconnecting for as long as the page
 * lives. `onPlaying` runs on every (re)start of the picture, `onOffline` as soon
 * as it is lost.
 */
export function keepPlaying(video, url, { onPlaying, onOffline }) {
    let session = null;
    let generation = 0;
    let attempt = 0;
    let lastPackets = 0;
    let lastProgress = 0;
    let live = false;

    function lose(from) {
        if (from !== generation) return;
        generation++;
        session?.close();
        session = null;
        live = false;
        video.srcObject = null;
        onOffline();
        setTimeout(connect, retryDelay(attempt++));
    }

    async function connect() {
        const current = ++generation;
        try {
            const opened = await openSession(
                url,
                (stream) => {
                    if (current !== generation || video.srcObject === stream) return;
                    video.srcObject = stream;
                    // Playback only starts with the first frame, which may be long after.
                    video.play().catch(() => {});
                },
                () => lose(current),
            );
            if (current === generation) session = opened;
            else opened.close();
        } catch {
            lose(current);
        }
    }

    video.addEventListener('playing', () => {
        if (!video.srcObject || live) return;
        live = true;
        attempt = 0;
        onPlaying(video.srcObject);
    });

    // A publisher that stops leaves the connection up and the last frame on screen.
    // The video clock keeps running then, so only the packets tell.
    setInterval(async () => {
        const current = generation;
        const packets = live && session ? await session.packetsReceived() : null;
        if (current !== generation) return;
        if (packets === null || packets !== lastPackets) {
            lastPackets = packets;
            lastProgress = performance.now();
        } else if (performance.now() - lastProgress > STALL_MS) {
            lose(current);
        }
    }, 1000);

    window.addEventListener('pagehide', () => session?.close());
    connect();
}
