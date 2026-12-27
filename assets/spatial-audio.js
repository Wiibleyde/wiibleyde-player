const DEFAULT_RADIUS = 5;
const SMOOTHING_S = 0.03;

// The same waveform reaching several panners comb-filters badly; staggering its
// arrival decorrelates them. Cycled over 8 steps to stay under audible echo.
const DECORRELATION_S = 0.007;

const positive = (value) => (Number(value) > 0 && Number.isFinite(Number(value)) ? Number(value) : null);

/**
 * Speakers of a `screenPosition` message: one position, or a rig in `speakers`.
 * A speaker without radius takes the shared one. Invalid entries are dropped.
 */
export function readSpeakers(message) {
    const shared = positive(message.radius) ?? DEFAULT_RADIUS;
    return [message.speakers ?? message].flat().flatMap((entry) => {
        const { x, y, z } = entry?.coordinates ?? entry ?? {};
        const position = [x, y, z].map((value) => (value == null ? NaN : Number(value)));
        return position.every(Number.isFinite) ? [{ position, radius: positive(entry.radius) ?? shared }] : [];
    });
}

/**
 * Plays a stream from positions in the game world.
 *
 *   source ─┬─ [delay] ─ panner ─┐
 *           └─ [delay] ─ panner ─┴─ gain ─ [compressor] ─ out
 */
export class SpatialAudio {
    #context = null;
    #source = null;
    #output = [];
    #branches = [];
    #speakers = [{ position: [0, 0, 0], radius: DEFAULT_RADIUS }];
    #listener = null;
    #muted;

    constructor(muted) {
        this.#muted = muted;
    }

    attach(stream) {
        this.detach();
        if (!stream.getAudioTracks().length) return;

        this.#context ??= new AudioContext();
        this.#context.resume().catch(() => {});
        this.#source = this.#context.createMediaStreamSource(stream);
        this.#build();
        this.#placeListener(0);
    }

    detach() {
        this.#clear();
        this.#source = null;
    }

    setSpeakers(speakers) {
        if (!speakers.length) return;
        const rebuild = speakers.length !== this.#speakers.length;
        this.#speakers = speakers;
        if (!this.#source) return;
        if (rebuild) this.#build();
        else this.#branches.forEach(({ panner }, i) => this.#place(panner, speakers[i]));
    }

    setListener({ coordinates: c, camera: f }) {
        this.#listener = [c.x, c.y, c.z, f.x, f.y, f.z];
        this.#placeListener(SMOOTHING_S);
    }

    #placeListener(smoothing) {
        if (!this.#source || !this.#listener) return;
        const { listener, currentTime } = this.#context;
        const { positionX, positionY, positionZ, forwardX, forwardY, forwardZ } = listener;
        [positionX, positionY, positionZ, forwardX, forwardY, forwardZ].forEach((param, i) => {
            if (smoothing) param.setTargetAtTime(this.#listener[i], currentTime, smoothing);
            else param.value = this.#listener[i];
        });
        listener.upX.value = 0;
        listener.upY.value = 0;
        listener.upZ.value = 1;
    }

    /** Full volume within 20 % of the radius, no further attenuation beyond it */
    #place(panner, { position: [x, y, z], radius }) {
        panner.refDistance = Math.max(1, radius * 0.2);
        panner.maxDistance = Math.max(panner.refDistance, radius);
        panner.positionX.value = x;
        panner.positionY.value = y;
        panner.positionZ.value = z;
    }

    #clear() {
        this.#source?.disconnect();
        for (const { delay, panner } of this.#branches) {
            delay?.disconnect();
            panner.disconnect();
        }
        for (const node of this.#output) node.disconnect();
        this.#branches = [];
        this.#output = [];
    }

    #build() {
        this.#clear();
        const context = this.#context;
        const count = this.#speakers.length;

        // Coincident speakers add up: normalise, and compress what still peaks.
        const gain = new GainNode(context, { gain: this.#muted ? 0 : 1 / Math.sqrt(count) });
        this.#output = count > 1 ? [gain, new DynamicsCompressorNode(context)] : [gain];
        this.#output.reduce((from, to) => from.connect(to)).connect(context.destination);

        this.#branches = this.#speakers.map((speaker, i) => {
            const panner = new PannerNode(context, { panningModel: 'HRTF', distanceModel: 'inverse' });
            this.#place(panner, speaker);
            panner.connect(gain);

            const offset = (i % 8) * DECORRELATION_S;
            const delay = offset > 0 ? new DelayNode(context, { delayTime: offset }) : null;
            if (delay) this.#source.connect(delay).connect(panner);
            else this.#source.connect(panner);

            return { delay, panner };
        });
    }
}
